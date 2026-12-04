/**
 * The QR printed beside a gun: `powerme:connector:<printed code>/<gun no>` (the string the driver
 * app scans, same as the simulator's sticker), drawn as an SVG by qrcode-generator, error
 * correction M. A charge point without a printed code yet has no QR.
 */
import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

export const connectorQrText = (code: string, gun: number) => `powerme:connector:${code}/${gun}`;

export function ConnectorQr({
  code,
  gun,
  size = 160,
}: {
  code: string;
  gun: number;
  size?: number;
}) {
  const text = connectorQrText(code, gun);
  const src = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createDataURL(4, 2);
  }, [text]);
  return (
    <figure className="connector-qr">
      <img src={src} width={size} height={size} alt={`Mã QR ${text}`} />
      <figcaption className="muted small">{text}</figcaption>
    </figure>
  );
}
