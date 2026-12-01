import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button, Card } from '@mantine/core';
import { useDebounced } from '../../core/search/search';
import { Credential } from '../../features/chargePoints/Credential';
import { PageHeader } from '../../ui/PageHeader';
import { useOnboardChargePointMutation, useUnassignedChargePointsQuery } from '../../core/api/api';
export function OnboardingPage() {
  const [params] = useSearchParams();
  const [serial, setSerial] = useState(params.get('serial') ?? '');
  const query = useDebounced(serial.trim());
  const navigate = useNavigate();
  const [onboard, { data: result, isLoading, reset, error }] = useOnboardChargePointMutation();
  const list = useUnassignedChargePointsQuery(
    { page: 1, pageSize: 50, ...(query ? { q: query } : {}) },
    { skip: !!result },
  );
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

  return (
    <>
      {' '}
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
          <>
            <label>
              Số seri trụ đã được giao
              <input
                className="input"
                value={serial}
                maxLength={25}
                onChange={(e) => setSerial(e.target.value)}
              />
            </label>
            {list.isLoading && <p>Đang tải danh sách trụ…</p>}
            {list.isError && <p role="alert">Chưa tải được danh sách trụ.</p>}
            {list.currentData?.items.length === 0 && <p>Không có trụ chờ kích hoạt phù hợp.</p>}
            {list.currentData?.items.map((cp) => (
              <div key={cp.id}>
                <strong>{cp.serial_number}</strong> · {cp.model} · {cp.site?.site_name}{' '}
                <Button disabled={isLoading} onClick={() => void onboard(cp.id)}>
                  Kích hoạt
                </Button>
              </div>
            ))}
            {error && (
              <p role="alert">
                Không kích hoạt được trụ. Hãy kiểm tra lại danh sách trụ được giao.
              </p>
            )}
          </>
        )}
      </Card>
    </>
  );
}
