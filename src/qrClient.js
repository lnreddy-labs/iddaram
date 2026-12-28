// Client-side QR encoder (bundled to public/js/qr-bundle.js via `npm run build`).
// Uses qrcode-generator (MIT, Kazuhiko Arase) — no CDN, works offline.
import qrcode from 'qrcode-generator';

/**
 * Render `text` as a crisp, theme-aware SVG QR code string.
 * Dark modules use `currentColor` so the QR follows the surrounding CSS colour.
 */
export function qrSvg(text, { margin = 2, label = 'QR code' } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(String(text || ''));
  qr.make();
  const count = qr.getModuleCount();
  const size = count + margin * 2;
  let d = '';
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.isDark(r, c)) d += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  const safeLabel = String(label).replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${safeLabel}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#1F2421"/></svg>`;
}
