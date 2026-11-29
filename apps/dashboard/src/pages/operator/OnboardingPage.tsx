/**
 * Đưa trụ vào vận hành — a page of its own, reached from the charge point list (header button, or a
 * row of "Chờ đưa vào vận hành" which passes `?serial=`).
 *   1. Form: a serial the admin registered (typing suggests the registered serials not onboarded
 *      yet, prefix match), one of our charging stations and 1–2 connectors. Each
 *      invalid field shows its message right beneath it; server refusals go under the field they
 *      are about.
 *   2. Result: the credential, shown once (only its hash is stored), with copy and download, for
 *      the technician to enter on the charge point. Leaving the page while it is shown asks first.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Autocomplete, Button, Card, Group } from '@mantine/core';
import { useEffect, useMemo } from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { ConnectorType } from '@powerme/shared';
import { Field, FieldError } from '../../components/Field';
import {
  errorMessage,
  SERIAL_SUGGESTION_SIZE,
  useOnboardChargePointMutation,
  useOperatorSitesQuery,
  useUnassignedChargePointsQuery,
  type ApiError,
} from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { Credential } from '../../features/chargePoints/Credential';
import {
  onboardSchema,
  type OnboardForm,
  type OnboardValues,
} from '../../features/chargePoints/onboardSchema';
import { PageHeader } from '../../ui/PageHeader';

export { SERIAL_RE } from '../../features/chargePoints/onboardSchema';

/** Power a new connector starts with; still editable. */
export const DEFAULT_CONNECTOR_KW = '60';

const CONNECTOR_LABEL: Record<ConnectorType, string> = {
  ccs2: 'CCS2',
  chademo: 'CHAdeMO',
  gbt: 'GB/T',
  type2: 'Loại 2 (châu Âu)',
};

/** Vietnamese text for each onboarding refusal; never the raw error. */
export function onboardError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'serial_not_registered':
      return 'Số seri chưa được quản trị viên đăng ký';
    case 'already_onboarded':
      return 'Trụ này đã được đưa vào vận hành';
    case 'site_of_other_operator':
      return 'Trạm sạc này không thuộc đơn vị vận hành';
    case 'site_not_found':
      return 'Không tìm thấy trạm sạc này';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ: số seri 3–25 ký tự (chữ, số, . _ -), 1–2 súng';
    case 'onboarding_unavailable':
      return 'Máy chủ chưa bật chức năng đưa trụ vào vận hành';
  }
  return errorMessage(err);
}

/** The field a server refusal is about (shown under it); null = a form-level message. */
function serverField(err: unknown): 'serial_number' | 'site_id' | null {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'serial_not_registered':
    case 'already_onboarded':
      return 'serial_number';
    case 'site_of_other_operator':
    case 'site_not_found':
      return 'site_id';
  }
  return null;
}

const connector = (no: 1 | 2) => ({
  connector_no: no,
  connector_type: 'ccs2' as const,
  max_power_kw: DEFAULT_CONNECTOR_KW,
});

export function OnboardingPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const sites = useOperatorSitesQuery();
  const [onboard, { data: result, isLoading, reset }] = useOnboardChargePointMutation();
  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<OnboardForm, unknown, OnboardValues>({
    resolver: zodResolver(onboardSchema),
    mode: 'onTouched',
    defaultValues: {
      serial_number: params.get('serial')?.slice(0, 40) ?? '',
      site_id: '',
      connectors: [connector(1), connector(2)],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'connectors' });
  // Serial suggestions: registered, not onboarded yet, starting with what was typed.
  const typed = useDebounced(useWatch({ control, name: 'serial_number' }).trim());
  const suggestions = useUnassignedChargePointsQuery(
    { page: 1, pageSize: SERIAL_SUGGESTION_SIZE, ...(typed ? { q: typed.slice(0, 48) } : {}) },
    { skip: !!result },
  );
  const { serialOptions, details } = useMemo(() => {
    const items = suggestions.data?.items ?? [];
    return {
      serialOptions: items.map((cp) => cp.serial_number),
      // Model and rated power shown beside each suggestion.
      details: new Map(
        items.map((cp) => [
          cp.serial_number,
          [cp.model, cp.rated_power_kw ? `${cp.rated_power_kw} kW` : null]
            .filter(Boolean)
            .join(' · '),
        ]),
      ),
    };
  }, [suggestions.data]);
  const siteList = sites.data?.items ?? [];
  const firstSite = siteList[0]?.id;
  const noSites = !!sites.data && siteList.length === 0;
  const busy = isLoading || isSubmitting;

  // The first station is chosen once the list arrives.
  useEffect(() => {
    if (firstSite && !getValues('site_id')) setValue('site_id', firstSite);
  }, [firstSite, getValues, setValue]);

  // The password is shown once: closing the tab or reloading while it is on screen asks first.
  useEffect(() => {
    if (!result) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [result]);

  const done = () => {
    reset(); // the password must not stay in the store
    void navigate('/operator/charge-points');
  };

  async function onValid(v: OnboardValues) {
    const res = await onboard({
      serial_number: v.serial_number,
      site_id: Number(v.site_id),
      connectors: v.connectors.map((c) => ({
        connector_no: c.connector_no,
        connector_type: c.connector_type,
        ...(c.max_power_kw ? { max_power_kw: Number(c.max_power_kw) } : {}),
      })),
    });
    if (!('error' in res)) return;
    const field = serverField(res.error);
    setError(field ?? 'root.server', { type: 'server', message: onboardError(res.error) });
  }

  return (
    <>
      <PageHeader
        crumbs={[
          { label: 'Trụ sạc', to: '/operator/charge-points' },
          { label: 'Đưa trụ vào vận hành' },
        ]}
        title={result ? 'Thông tin đăng nhập của trụ sạc' : 'Đưa trụ vào vận hành'}
      />
      <Card className="onboarding-card">
        {result ? (
          <Credential
            result={result}
            actions={
              <>
                <Button
                  component={Link}
                  variant="default"
                  to={`/operator/charge-points/${result.charge_point_id}`}
                  onClick={() => reset()}
                >
                  Xem trụ sạc
                </Button>
                <Button type="button" onClick={done}>
                  Đã lưu, về danh sách
                </Button>
              </>
            }
          />
        ) : (
          <form
            className="onboarding-form"
            noValidate
            onSubmit={(e) => void handleSubmit(onValid)(e)}
          >
            {/* Mantine owns this field's label and error so they stay linked to the input
                (aria-describedby); the message is red under it like the other fields. */}
            <Controller
              control={control}
              name="serial_number"
              render={({ field }) => (
                <Autocomplete
                  label="Số seri"
                  error={errors.serial_number?.message}
                  classNames={{ root: 'field', error: 'form-error' }}
                  ref={field.ref}
                  name={field.name}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  data={serialOptions}
                  maxLength={40}
                  placeholder="Gõ để tìm số seri đã đăng ký, VD: SIM-0005"
                  autoFocus
                  // The server already filters by prefix; show its list as is.
                  filter={({ options }) => options}
                  comboboxProps={{ withinPortal: false }}
                  renderOption={({ option }) => (
                    <span>
                      {option.value}
                      {details.get(option.value) && (
                        <span className="muted small"> · {details.get(option.value)}</span>
                      )}
                    </span>
                  )}
                />
              )}
            />
            <Field label="Trạm sạc" error={errors.site_id?.message}>
              {(a11y) => (
                <select {...a11y} {...register('site_id')} className="input" disabled={noSites}>
                  {siteList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.site_code} · {s.site_name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {sites.error && <FieldError message={errorMessage(sites.error)} />}
            {noSites && <p className="muted small">Chưa có trạm sạc nào.</p>}
            <fieldset className="connectors">
              <legend>Súng</legend>
              {fields.map((f, i) => (
                <div key={f.id} className="connector-row">
                  <span>Súng {f.connector_no}</span>
                  <Field label={`Loại súng ${f.connector_no}`}>
                    {(a11y) => (
                      <select
                        {...a11y}
                        {...register(`connectors.${i}.connector_type`)}
                        className="input"
                      >
                        {(Object.keys(CONNECTOR_LABEL) as ConnectorType[]).map((t) => (
                          <option key={t} value={t}>
                            {CONNECTOR_LABEL[t]}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field
                    label={`Công suất súng ${f.connector_no} (kW)`}
                    error={errors.connectors?.[i]?.max_power_kw?.message}
                  >
                    {(a11y) => (
                      <input
                        {...a11y}
                        {...register(`connectors.${i}.max_power_kw`)}
                        className="input"
                        inputMode="decimal"
                      />
                    )}
                  </Field>
                </div>
              ))}
              <Button
                type="button"
                size="compact-sm"
                variant="subtle"
                onClick={() => (fields.length === 2 ? remove(1) : append(connector(2)))}
              >
                {fields.length === 2 ? 'Bỏ súng 2' : 'Thêm súng 2'}
              </Button>
              <FieldError
                message={errors.connectors?.root?.message ?? errors.connectors?.message}
              />
            </fieldset>
            <FieldError message={errors.root?.server?.message} />
            <Group justify="flex-end" gap="sm">
              <Button
                component={Link}
                to="/operator/charge-points"
                variant="subtle"
                color="slate"
                disabled={busy}
              >
                Huỷ
              </Button>
              <Button type="submit" disabled={busy || noSites}>
                {busy ? 'Đang gửi…' : 'Đưa vào vận hành'}
              </Button>
            </Group>
          </form>
        )}
      </Card>
    </>
  );
}
