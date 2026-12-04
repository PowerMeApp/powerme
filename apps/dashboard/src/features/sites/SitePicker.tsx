/**
 * Choose a station (T173, "Đăng ký trụ"): a searchable dropdown over the admin station list,
 * matched on code, name or address (accents ignored: "thu duc" finds "Thủ Đức").
 */
import { SITE_PICKER_SIZE, useListAdminSitesQuery } from '../../core/api/api';
import { SearchSelect } from '../../ui/SearchSelect';

export function SitePicker({
  value,
  onChange,
  label = 'Trạm được giao',
  error,
}: {
  /** The chosen site id; '' = none. */
  value: string;
  onChange: (siteId: string) => void;
  label?: string;
  error?: string | undefined;
}) {
  const sites = useListAdminSitesQuery({ page_size: SITE_PICKER_SIZE });
  return (
    <SearchSelect
      label={label}
      value={value}
      onChange={onChange}
      options={(sites.data?.items ?? []).map((s) => ({
        value: s.site_id,
        label: `${s.site_code} · ${s.site_name}`,
        ...(s.address ? { detail: s.address } : {}),
      }))}
      placeholder="Gõ mã trạm, tên hoặc địa chỉ"
      nothingFound="Không có trạm nào khớp"
      loading={sites.isLoading}
      error={error}
    />
  );
}
