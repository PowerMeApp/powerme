/**
 * "Tạo trạm" (QA-25, T173, T210), its own page under "Trạm & trụ" › "Trạm sạc" (/admin/sites/new):
 *   1. Thông tin trạm: code and name.
 *   2. Vị trí: address with Vietmap suggestions (a pick fills both coordinates), Vĩ độ / Kinh độ,
 *      and the map, open from the start, to place the pin exactly.
 *   3. Trụ theo model (optional, 0–20): rows of a searchable model + count. WF-05 option A: the
 *      charge points are only registered; the Operator activates each one.
 *   4. Nhân viên phụ trách (T246): a new account, an existing active account of the company (it keeps
 *      its other stations), or none for now (assign later on the station page or Gán trạm).
 * POST /admin/v1/sites, then (unless "Chưa gán nhân viên") the account call. The result dialog
 * closes onto the new station page.
 */
import { Button, Group } from '@mantine/core';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { ProvisionSiteResult } from '@powerme/shared';
import { Field, FieldError } from '../../components/Field';
import { useCreateAdminSiteMutation } from '../../core/api/api';
import { useSoleOperator } from '../../features/operators/useSoleOperator';
import {
  MAX_SITE_CODE,
  MAX_SITE_NAME,
  parseOrder,
  siteError,
  validateSite,
  type SiteFormErrors,
  type SiteFormValues,
} from '../../features/sites/format';
import {
  AccountFields,
  EMPTY_ACCOUNT,
  useLinkAccount,
  validateAccount,
  type AccountErrors,
  type AccountOutcome,
} from '../../features/sites/OperatorAccount';
import {
  LocationFields,
  OrderList,
  ProvisionResultDialog,
  useOrder,
} from '../../features/sites/SiteDialogs';
import { Notice } from '../../ui/Notice';
import { PageHeader, Section } from '../../ui/PageHeader';

const EMPTY: SiteFormValues = {
  site_code: '',
  site_name: '',
  address: '',
  latitude: '',
  longitude: '',
};

export function AdminSiteCreatePage() {
  const navigate = useNavigate();
  const { operator, missing } = useSoleOperator();
  const [createSite, { isLoading }] = useCreateAdminSiteMutation();
  const [v, setV] = useState<SiteFormValues>(EMPTY);
  const [errors, setErrors] = useState<SiteFormErrors>({});
  const [server, setServer] = useState<string>();
  const order = useOrder();
  const [account, setAccount] = useState(EMPTY_ACCOUNT);
  const [accountErrors, setAccountErrors] = useState<AccountErrors>({});
  const [linking, setLinking] = useState(false);
  const [result, setResult] = useState<{ r: ProvisionSiteResult; account?: AccountOutcome }>();
  const link = useLinkAccount();
  const set = (patch: Partial<SiteFormValues>) => setV((x) => ({ ...x, ...patch }));
  const busy = isLoading || linking;

  async function submit() {
    setServer(undefined);
    const { errors: e, latitude, longitude } = validateSite(v);
    const items = parseOrder(order.rows, 0);
    if (!items.ok) e.order = items.message;
    setErrors(e);
    const ae = validateAccount(account);
    setAccountErrors(ae);
    if (Object.keys(e).length || !items.ok || Object.keys(ae).length)
      return setServer('Kiểm tra lại các ô báo lỗi.');
    if (!operator) return setServer('Chưa có đơn vị vận hành đang hoạt động để gắn trạm');
    const address = v.address.trim();
    const res = await createSite({
      operator_id: Number(operator.id),
      site_code: v.site_code.trim(),
      site_name: v.site_name.trim(),
      ...(address ? { address } : {}),
      ...(latitude !== null && longitude !== null ? { latitude, longitude } : {}),
      charge_points: items.items,
    });
    if ('error' in res) {
      const msg = siteError(res.error);
      if ((res.error as { code?: string }).code === 'site_code_exists')
        setErrors({ site_code: msg });
      else setServer(msg);
      return;
    }
    if (account.mode === 'none') return setResult({ r: res.data });
    // Step 2: the site exists now, so whatever happens the result dialog shows it.
    setLinking(true);
    const linked = await link(res.data.site, account);
    setLinking(false);
    setResult({
      r: res.data,
      account: linked.ok
        ? {
            ok: true,
            email: linked.account.email,
            created: account.mode === 'new',
          }
        : { ok: false, reason: linked.reason },
    });
  }

  return (
    <>
      <PageHeader
        crumbs={[
          { label: 'Trạm & trụ' },
          { label: 'Trạm sạc', to: '/admin/sites' },
          { label: 'Tạo trạm' },
        ]}
        title="Tạo trạm"
        subtitle="Trạm mới, vị trí, trụ theo model và tài khoản nhân viên vận hành"
      />
      {missing && (
        <Notice tone="error">
          Chưa có đơn vị vận hành đang hoạt động, nên chưa tạo được trạm.
        </Notice>
      )}
      <form
        aria-label="Tạo trạm"
        className="site-create-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <Section label="Thông tin trạm">
          <Field label="Mã trạm" error={errors.site_code}>
            {(a11y) => (
              <input
                {...a11y}
                className="input"
                maxLength={MAX_SITE_CODE + 5}
                placeholder="VD: HCM-TD-03 (mã tỉnh trước)"
                value={v.site_code}
                onChange={(e) => set({ site_code: e.currentTarget.value })}
              />
            )}
          </Field>
          <Field label="Tên trạm" error={errors.site_name}>
            {(a11y) => (
              <input
                {...a11y}
                className="input"
                maxLength={MAX_SITE_NAME + 10}
                value={v.site_name}
                onChange={(e) => set({ site_name: e.currentTarget.value })}
              />
            )}
          </Field>
        </Section>
        <Section label="Vị trí">
          <LocationFields value={v} errors={errors} onChange={set} mapOpen />
        </Section>
        <Section label="Trụ theo model (tuỳ chọn)">
          <OrderList order={order} error={errors.order} />
        </Section>
        <Section label="Nhân viên phụ trách">
          <AccountFields
            value={account}
            errors={accountErrors}
            operatorId={operator?.id ?? null}
            allowNone
            onChange={(p) => setAccount((x) => ({ ...x, ...p }))}
          />
        </Section>
        <FieldError message={server} />
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={() => void navigate('/admin/sites')} disabled={busy}>
            Hủy
          </Button>
          <Button type="submit" color="teal" loading={busy} disabled={missing}>
            Tạo trạm
          </Button>
        </Group>
      </form>
      {result && (
        <ProvisionResultDialog
          result={result.r}
          account={result.account}
          onClose={() => void navigate(`/admin/sites/${result.r.site.site_id}`)}
        />
      )}
    </>
  );
}
