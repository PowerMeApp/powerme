/**
 * A charge point's credential (OCPP address, identity, password), shown once after onboarding or
 * after "Cấp lại mật khẩu". Only the hash is stored, so the block offers copy and a .txt download.
 * The dashboard cannot reach a charge point before its first connection (OCPP: the charge point
 * calls the CSMS), so a technician enters these values on the charge point (or the simulator).
 */
import { Button, Group } from '@mantine/core';
import { IconCopy, IconDownload } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import type { OnboardResult } from '@powerme/shared';
import { saveFile } from '../../core/download/saveFile';
import { Notice } from '../../ui/Notice';
import { StatusBadge } from '../../ui/StatusBadge';
import { LIFECYCLE } from './format';

/** The text of the downloaded file: one "label: value" line each, no secrets beyond the three. */
export function credentialText(
  result: Pick<OnboardResult, 'display_code' | 'ocpp_url' | 'identity' | 'password'>,
): string {
  return [
    `Trụ sạc: ${result.display_code}`,
    `Địa chỉ kết nối (OCPP URL): ${result.ocpp_url}`,
    `Tên đăng nhập của trụ: ${result.identity}`,
    `Mật khẩu: ${result.password}`,
    '',
  ].join('\n');
}

export function Credential({ result, actions }: { result: OnboardResult; actions?: ReactNode }) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (label: string, value: string) =>
    void navigator.clipboard?.writeText(value).then(() => setCopied(label));
  const rows: [string, string][] = [
    ['Địa chỉ kết nối', result.ocpp_url],
    ['Tên đăng nhập của trụ', result.identity],
    ['Mật khẩu', result.password],
  ];
  return (
    <div className="credential-block">
      <div>
        Trụ <b>{result.display_code}</b> ·{' '}
        <StatusBadge tone="muted">{LIFECYCLE[result.lifecycle]}</StatusBadge>
      </div>
      <Notice tone="error">
        Mật khẩu chỉ hiện một lần — tải xuống hoặc nhập vào trụ trước khi rời trang.
      </Notice>
      <dl className="credential">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <code>{value}</code>
              <Button
                type="button"
                size="compact-sm"
                variant="subtle"
                color="slate"
                leftSection={<IconCopy size={14} aria-hidden="true" />}
                aria-label={`Sao chép ${label}`}
                onClick={() => copy(label, value)}
              >
                {copied === label ? 'Đã chép' : 'Sao chép'}
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      {result.simulator_pending && (
        <Notice tone="ok">
          Trụ đã hiện &quot;Chờ kích hoạt&quot; trên trình mô phỏng — nhập mật khẩu ở trang trụ để
          kích hoạt.
        </Notice>
      )}
      <p className="muted small">
        Kỹ thuật viên nhập ba thông tin này vào trụ sạc (hoặc trụ giả lập). Trụ tự chuyển sang "Đang
        hoạt động" khi kết nối lần đầu.
      </p>
      <Group justify="flex-end" gap="sm">
        <Button
          type="button"
          variant="default"
          leftSection={<IconDownload size={16} aria-hidden="true" />}
          onClick={() => saveFile(credentialText(result), `${result.identity}-dang-nhap.txt`)}
        >
          Tải xuống
        </Button>
        {actions}
      </Group>
    </div>
  );
}
