// Shared Story-ready PNG card exporter for Iddaram Originals.
// Renders a 1080×1350 card matching the user's current palette and shares via
// Web Share API (mobile) or triggers a clean PNG download (desktop).

function readColors() {
  const styles = getComputedStyle(document.documentElement);
  const v = (k, fb) => (styles.getPropertyValue(k) || '').trim() || fb;
  const dark = document.documentElement.getAttribute('data-mode') === 'dark';
  return {
    dark,
    bg: v('--bg', dark ? '#171920' : '#FAF7F2'),
    surface: v('--surface', dark ? '#22252E' : '#FFFFFF'),
    ink: v('--ink', dark ? '#F3EFE8' : '#1F2421'),
    muted: v('--ink-muted', dark ? '#A9A49B' : '#5C615C'),
    border: v('--border', dark ? '#343844' : '#E6DFD3'),
    p0: v('--p0', '#E05A47'),
    p1: v('--p1', '#2A7B76'),
    gold: v('--gold', '#D99B26'),
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawShareCardBase(canvas, { badge, title, subtitle, footerNote } = {}) {
  const W = 1080;
  const H = 1350;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const c = readColors();

  // Warm soft gradient background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, c.bg);
  bg.addColorStop(1, c.dark ? '#11131A' : '#F1E8DA');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative glow orbs
  ctx.save();
  ctx.globalAlpha = c.dark ? 0.14 : 0.16;
  ctx.fillStyle = c.p0;
  ctx.beginPath();
  ctx.arc(160, 180, 260, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c.p1;
  ctx.beginPath();
  ctx.arc(920, 1180, 290, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Inner card surface
  ctx.save();
  roundRectPath(ctx, 56, 56, W - 112, H - 112, 48);
  ctx.fillStyle = c.surface;
  ctx.shadowColor = 'rgba(0,0,0,0.14)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = c.border;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 56, 56, W - 112, H - 112, 48);
  ctx.stroke();

  // Brand header
  ctx.fillStyle = c.p0;
  ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('IDDARAM · ఇద్దరం', W / 2, 132);

  if (badge) {
    ctx.fillStyle = c.muted;
    ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(badge.toUpperCase(), W / 2, 174);
  }

  if (title) {
    ctx.fillStyle = c.ink;
    ctx.font = '800 60px Fraunces, Georgia, serif';
    ctx.fillText(title, W / 2, 256);
  }

  if (subtitle) {
    ctx.fillStyle = c.muted;
    ctx.font = '700 30px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(subtitle, W / 2, 310);
  }

  // Footer
  ctx.fillStyle = c.muted;
  ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(footerNote || 'Play together free · iddaram.cloud.run', W / 2, H - 110);

  return { ctx, colors: c, width: W, height: H };
}

export async function exportCanvasShareCard(canvas, filename = 'iddaram-moment.png', shareText = 'Played this on Iddaram!') {
  if (!canvas || typeof canvas.toBlob !== 'function') return { ok: false };
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return { ok: false };

  try {
    const file = new File([blob], filename, { type: 'image/png' });
    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Iddaram', text: shareText });
      return { ok: true, method: 'share' };
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return { ok: false, cancelled: true };
  }

  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { ok: true, method: 'download' };
  } catch (_) {
    return { ok: false };
  }
}
