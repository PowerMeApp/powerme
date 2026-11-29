// qr.js — QA-14: tem QR "powerme:connector:<mã trên trụ>/<súng>" (cùng chuỗi QA-09 trên trang trụ),
// dùng cho nhãn HTML cạnh súng (Overlay) và tấm tem dán trên mặt kính trụ 3D (Scene).
import qrcode from 'qrcode-generator';

export const qrText = (code, gun) => `powerme:connector:${code}/${gun}`;

/** Ma trận QR: { n, dark(r, c) }; mức sửa lỗi M như tem trên trang trụ. */
export function qrMatrix(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return { n, dark: (r, c) => q.isDark(r, c) };
}

/** Một path SVG cho mọi ô tối (viewBox 0..n) — gọn và nét ở mọi cỡ. */
export function qrPath(text) {
  const { n, dark } = qrMatrix(text);
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return { n, d };
}
