/**
 * T246 — Gán trạm (UI-43, UC-ADM-15, FR-22, BR-P61–P64). One Operator account runs any number of
 * stations of its Operator company; a station has at most one account; only an Admin assigns.
 * Left: the Operator accounts (search, station count). Right: the chosen account (`?user=`): its
 * stations (Chuyển, Lịch sử, Bỏ gán) and the company's stations with no account yet, ticked and
 * assigned together. Moving = unassign, then assign (the CSMS answers 409 `site_has_operator` to a
 * direct assign). API: GET /admin/v1/site-assignments, PUT /admin/v1/sites/{id}/operator,
 * GET /admin/v1/sites/{id}/assignment-events (T270).
 */
import {
  Badge,
  Button,
  Checkbox,
  Grid,
  Group,
  Loader,
  Stack,
  Table,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { AssignmentOperator, AssignmentSite } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  errorMessage,
  useAssignSiteOperatorMutation,
  useSiteAssignmentEventsQuery,
  useSiteAssignmentsQuery,
} from '../../core/api/api';
import { when } from '../../core/format/time';
import { userError } from '../../features/users/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Sheet } from '../../ui/Sheet';
import { StatusBadge } from '../../ui/StatusBadge';

const siteLabel = (s: AssignmentSite) => `${s.site_code} · ${s.site_name}`;
/** Only an active account of an active company gets new stations (the CSMS checks it too). */
const canTake = (o: AssignmentOperator) =>
  o.account_status === 'active' && o.operator_status === 'active';
const fold = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

type Dialog =
  | { kind: 'move'; site: AssignmentSite }
  | { kind: 'unassign'; site: AssignmentSite }
  | { kind: 'history'; site: AssignmentSite };

export function SiteAssignmentsPage() {
  const { data, error, isLoading } = useSiteAssignmentsQuery();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const operators = data?.operators ?? [];
  const selectedId = params.get('user') ?? operators[0]?.operator_user_id ?? null;
  const selected = operators.find((o) => o.operator_user_id === selectedId) ?? null;
  const shown = useMemo(() => {
    const q = fold(search.trim());
    if (!q) return operators;
    return operators.filter((o) =>
      fold(`${o.full_name} ${o.email} ${o.operator_name}`).includes(q),
    );
  }, [operators, search]);

  const select = (id: string) => {
    setNote(null);
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('user', id);
      return next;
    });
  };
  const done = (text: string, tone: 'ok' | 'error' = 'ok') => {
    setDialog(null);
    setNote({ tone, text });
  };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }, { label: 'Gán trạm' }]}
        title="Gán trạm cho Operator"
        subtitle="Một tài khoản Operator phụ trách được nhiều trạm của đơn vị mình; mỗi trạm có tối đa một tài khoản phụ trách."
      />
      {note && (
        <Notice tone={note.tone} role={note.tone === 'error' ? 'alert' : 'status'}>
          {note.text}
        </Notice>
      )}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error ? (
        <Notice tone="error" role="alert">
          {errorMessage(error)}
        </Notice>
      ) : operators.length === 0 ? (
        <EmptyState>
          Chưa có tài khoản Operator nào. Tạo tài khoản ở{' '}
          <Link to="/admin/staff">Tài khoản nhân sự</Link> trước.
        </EmptyState>
      ) : (
        <Grid gap="lg">
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Stack gap="xs">
              <TextInput
                label="Tìm tài khoản Operator"
                placeholder="Tên, email hoặc đơn vị"
                value={search}
                onChange={(e) => setSearch(e.currentTarget.value)}
              />
              <nav aria-label="Tài khoản Operator" className="assign-accounts">
                {shown.length === 0 && (
                  <Text className="muted small">Không có tài khoản khớp.</Text>
                )}
                {shown.map((o) => (
                  <UnstyledButton
                    key={o.operator_user_id}
                    className="assign-account"
                    data-active={o.operator_user_id === selectedId || undefined}
                    aria-current={o.operator_user_id === selectedId ? 'true' : undefined}
                    onClick={() => select(o.operator_user_id)}
                  >
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <span>
                        <span className="assign-account-name">{o.full_name}</span>
                        <span className="muted small assign-account-email">{o.email}</span>
                      </span>
                      <Badge
                        variant="light"
                        color={o.sites.length ? 'teal' : 'slate'}
                        aria-label={`${o.sites.length} trạm`}
                      >
                        {o.sites.length} trạm
                      </Badge>
                    </Group>
                    {!canTake(o) && (
                      <StatusBadge tone="muted" size="sm">
                        {o.operator_status !== 'active' ? 'Đơn vị ngừng hoạt động' : 'Đã khoá'}
                      </StatusBadge>
                    )}
                  </UnstyledButton>
                ))}
              </nav>
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 8 }}>
            {selected ? (
              <AccountPanel
                key={selected.operator_user_id}
                account={selected}
                free={(data?.unassigned_sites ?? []).filter(
                  (s) => s.operator_id === selected.operator_id,
                )}
                onAction={(d) => {
                  setNote(null);
                  setDialog(d);
                }}
                onDone={done}
              />
            ) : (
              <Notice tone="warn">
                Không tìm thấy tài khoản này. Chọn một tài khoản bên trái.
              </Notice>
            )}
          </Grid.Col>
        </Grid>
      )}
      {dialog?.kind === 'move' && selected && (
        <MoveDialog
          site={dialog.site}
          from={selected}
          targets={operators.filter(
            (o) =>
              o.operator_user_id !== selected.operator_user_id &&
              o.operator_id === dialog.site.operator_id &&
              canTake(o),
          )}
          onDone={done}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'unassign' && selected && (
        <UnassignDialog
          site={dialog.site}
          from={selected}
          onDone={done}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'history' && (
        <HistorySheet site={dialog.site} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

function AccountPanel({
  account,
  free,
  onAction,
  onDone,
}: {
  account: AssignmentOperator;
  free: AssignmentSite[];
  onAction: (d: Dialog) => void;
  onDone: (text: string, tone?: 'ok' | 'error') => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [assign, { isLoading }] = useAssignSiteOperatorMutation();
  const [failure, setFailure] = useState<string | null>(null);
  const open = canTake(account);

  async function assignPicked() {
    setFailure(null);
    const ok: string[] = [];
    for (const id of picked) {
      const site = free.find((s) => s.site_id === id);
      const res = await assign({ siteId: id, operator_user_id: account.operator_user_id });
      if ('error' in res) {
        setFailure(`${site ? siteLabel(site) : id}: ${userError(res.error)}`);
        break;
      }
      ok.push(site ? site.site_code : id);
    }
    setPicked([]);
    if (ok.length) onDone(`Đã gán ${ok.join(', ')} cho ${account.email}`);
  }

  return (
    <Stack gap="lg">
      <div>
        <Text fw={600} size="lg">
          <Link className="cell-title" to={`/admin/staff/${account.operator_user_id}`}>
            {account.full_name}
          </Link>
        </Text>
        <Text className="muted small">
          {account.email} · {account.operator_name}
        </Text>
      </div>
      <DataTable label={`Trạm ${account.full_name} đang phụ trách`} minWidth={520}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Trạm đang phụ trách ({account.sites.length})</Table.Th>
            <Table.Th>Thao tác</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {account.sites.length === 0 ? (
            <Table.Tr>
              <Table.Td colSpan={2} className="muted">
                Chưa được gán trạm nào. Tài khoản này chưa dùng được màn vận hành.
              </Table.Td>
            </Table.Tr>
          ) : (
            account.sites.map((s) => (
              <Table.Tr key={s.site_id}>
                <Table.Td>
                  <Link className="cell-title" to={`/admin/sites/${s.site_id}`}>
                    {siteLabel(s)}
                  </Link>
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => onAction({ kind: 'move', site: s })}
                    >
                      Chuyển
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => onAction({ kind: 'history', site: s })}
                    >
                      Lịch sử
                    </Button>
                    <Button
                      size="xs"
                      variant="light"
                      color="danger"
                      onClick={() => onAction({ kind: 'unassign', site: s })}
                    >
                      Bỏ gán
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))
          )}
        </Table.Tbody>
      </DataTable>
      <section aria-label="Gán thêm trạm">
        <Text fw={600} mb="xs">
          Gán thêm trạm chưa có Operator ({account.operator_name})
        </Text>
        {!open ? (
          <Notice tone="warn">
            {account.operator_status !== 'active'
              ? 'Đơn vị vận hành của tài khoản này đã ngừng hoạt động, không gán thêm trạm được.'
              : 'Tài khoản đang bị khoá, không gán thêm trạm được.'}
          </Notice>
        ) : free.length === 0 ? (
          <Text className="muted small">
            Mọi trạm của đơn vị này đều đã có Operator phụ trách. Bỏ gán hoặc chuyển trạm từ tài
            khoản khác, hoặc <Link to="/admin/sites/new">tạo trạm mới</Link>.
          </Text>
        ) : (
          <Stack gap="xs">
            <Checkbox.Group value={picked} onChange={setPicked} label="Chọn một hoặc nhiều trạm">
              <Stack gap={6} mt={6}>
                {free.map((s) => (
                  <Checkbox key={s.site_id} value={s.site_id} label={siteLabel(s)} />
                ))}
              </Stack>
            </Checkbox.Group>
            <Group>
              <Button
                disabled={!picked.length}
                loading={isLoading}
                onClick={() => void assignPicked()}
              >
                {picked.length ? `Gán ${picked.length} trạm` : 'Gán trạm'}
              </Button>
            </Group>
          </Stack>
        )}
        <FieldError message={failure ?? undefined} />
      </section>
    </Stack>
  );
}

function MoveDialog({
  site,
  from,
  targets,
  onDone,
  onCancel,
}: {
  site: AssignmentSite;
  from: AssignmentOperator;
  targets: AssignmentOperator[];
  onDone: (text: string, tone?: 'ok' | 'error') => void;
  onCancel: () => void;
}) {
  const [to, setTo] = useState(targets[0]?.operator_user_id ?? '');
  const [assign, { isLoading }] = useAssignSiteOperatorMutation();
  const [failure, setFailure] = useState<string | null>(null);
  const target = targets.find((o) => o.operator_user_id === to);

  async function confirm() {
    if (!target) return;
    setFailure(null);
    const off = await assign({ siteId: site.site_id, operator_user_id: null });
    if ('error' in off) return setFailure(userError(off.error));
    const on = await assign({ siteId: site.site_id, operator_user_id: target.operator_user_id });
    if ('error' in on)
      return onDone(
        `Đã bỏ gán ${site.site_code} khỏi ${from.email} nhưng chưa gán được cho ${target.email}: ${userError(on.error)} Trạm đang chưa có Operator.`,
        'error',
      );
    onDone(`Đã chuyển ${site.site_code} từ ${from.email} sang ${target.email}`);
  }

  return (
    <ConfirmDialog
      title={`Chuyển trạm ${site.site_code}`}
      confirmLabel="Chuyển trạm"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      {targets.length === 0 ? (
        <p>
          Đơn vị {site.operator_name} không còn tài khoản Operator đang hoạt động nào khác. Tạo tài
          khoản ở Tài khoản nhân sự trước.
        </p>
      ) : (
        <>
          <Field label="Chuyển sang tài khoản">
            {(a11y) => (
              <select
                {...a11y}
                className="input"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              >
                {targets.map((o) => (
                  <option key={o.operator_user_id} value={o.operator_user_id}>
                    {o.full_name} · {o.email} ({o.sites.length} trạm)
                  </option>
                ))}
              </select>
            )}
          </Field>
          <p>
            Trạm {siteLabel(site)} sẽ thôi do {from.email} phụ trách và giao cho{' '}
            {target?.email ?? '…'}. Hệ thống bỏ gán rồi gán lại, cả hai lần đều ghi vào lịch sử.
          </p>
        </>
      )}
      <FieldError message={failure ?? undefined} />
    </ConfirmDialog>
  );
}

function UnassignDialog({
  site,
  from,
  onDone,
  onCancel,
}: {
  site: AssignmentSite;
  from: AssignmentOperator;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const [assign, { isLoading, error }] = useAssignSiteOperatorMutation();
  async function confirm() {
    const res = await assign({ siteId: site.site_id, operator_user_id: null });
    if (!('error' in res)) onDone(`Đã bỏ gán ${site.site_code} khỏi ${from.email}`);
  }
  return (
    <ConfirmDialog
      title={`Bỏ gán trạm ${site.site_code}`}
      danger
      confirmLabel="Bỏ gán"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      <p>
        {from.email} thôi phụ trách trạm {siteLabel(site)}. Trạm sẽ chưa có Operator cho tới khi
        được gán lại
        {from.sites.length === 1
          ? '; tài khoản này không còn trạm nào nên chưa dùng được màn vận hành.'
          : '.'}
      </p>
      <FieldError message={error ? userError(error) : undefined} />
    </ConfirmDialog>
  );
}

const ACTION = { assign: 'Gán', unassign: 'Bỏ gán' } as const;

/** T270: the station's assignment history, newest first (who, to whom, when). */
export function HistorySheet({
  site,
  onClose,
}: {
  site: Pick<AssignmentSite, 'site_id' | 'site_code' | 'site_name'>;
  onClose: () => void;
}) {
  return (
    <Sheet title={`Lịch sử gán trạm ${site.site_code} · ${site.site_name}`} onClose={onClose}>
      <AssignmentHistory siteId={site.site_id} />
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={onClose}>
          Đóng
        </Button>
      </Group>
    </Sheet>
  );
}

/** Assignment history table of one station (also on the Admin station page). */
export function AssignmentHistory({ siteId }: { siteId: string }) {
  const { data, error, isLoading } = useSiteAssignmentEventsQuery(siteId);
  if (isLoading) return <Loader size="sm" aria-label="Đang tải lịch sử…" />;
  if (error) return <Notice tone="error">{errorMessage(error)}</Notice>;
  const items = data?.items ?? [];
  if (!items.length) return <Text className="muted small">Trạm chưa có lần gán nào.</Text>;
  return (
    <DataTable label="Lịch sử gán trạm" minWidth={480}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Thời điểm</Table.Th>
          <Table.Th>Thao tác</Table.Th>
          <Table.Th>Tài khoản Operator</Table.Th>
          <Table.Th>Admin thực hiện</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {items.map((e) => (
          <Table.Tr key={e.id}>
            <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
            <Table.Td>
              <StatusBadge tone={e.action === 'assign' ? 'ok' : 'muted'} size="sm">
                {ACTION[e.action]}
              </StatusBadge>
            </Table.Td>
            <Table.Td>
              {e.operator_user_id ? (
                <Link to={`/admin/staff/${e.operator_user_id}`}>
                  {e.operator_name ?? `#${e.operator_user_id}`}
                </Link>
              ) : (
                <span className="muted">—</span>
              )}
              {e.operator_email && <div className="muted small">{e.operator_email}</div>}
            </Table.Td>
            <Table.Td>{e.actor_name ?? `#${e.actor_id}`}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}
