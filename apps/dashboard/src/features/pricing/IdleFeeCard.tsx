/**
 * T257 (BR-P67): the idle fee of one price version, read-only, on the plan's page. Minutes count
 * from when charging stopped; minute ≤ `grace_min` is free. A cap of 0 means no idle fee at all.
 * Publishing a new price from Pricing Lab keeps the idle fee of the version in force.
 */
import { Card, Title } from '@mantine/core';
import type { IdleFee } from '@powerme/shared';
import { vnd } from './format';

export function IdleFeeCard({ fee }: { fee: IdleFee }) {
  const off = fee.cap_vnd === 0;
  return (
    <Card component="section" className="tile" aria-label="Phí chiếm chỗ">
      <Title order={2} className="tile-title">
        Phí chiếm chỗ
      </Title>
      {off ? (
        <p>Không thu phí chiếm chỗ.</p>
      ) : (
        <dl className="info-list">
          <div>
            <dt>Miễn phí</dt>
            <dd>{fee.grace_min} phút đầu sau khi sạc xong</dd>
          </div>
          {fee.steps.map((s) => (
            <div key={s.from_minute}>
              <dt>
                {s.to_minute === null
                  ? `Từ phút ${s.from_minute}`
                  : `Phút ${s.from_minute} – ${s.to_minute}`}
              </dt>
              <dd>{vnd(s.vnd_per_minute)}/phút</dd>
            </div>
          ))}
          <div>
            <dt>Tối đa mỗi phiên</dt>
            <dd>{vnd(fee.cap_vnd)}</dd>
          </div>
          <div>
            <dt>Trụ AC</dt>
            <dd>{fee.on_ac ? 'Có thu' : 'Không thu'}</dd>
          </div>
        </dl>
      )}
      <p className="muted small">
        Phí chiếm chỗ được giữ nguyên khi công bố giá mới từ Pricing Lab.
      </p>
    </Card>
  );
}
