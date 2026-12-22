/* Lightweight canvas confetti celebration */

const COLORS = ['#E05A47', '#2A7B76', '#D99B26', '#7A5BA8', '#F6C96E', '#4E8B63', '#F48FB1'];

export function launchConfetti(count = 110) {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = (canvas.width = window.innerWidth);
  const h = (canvas.height = window.innerHeight);

  const pieces = Array.from({ length: count }, () => ({
    x: w * (0.2 + Math.random() * 0.6),
    y: h * (0.1 + Math.random() * 0.2),
    vx: (Math.random() - 0.5) * 10,
    vy: -Math.random() * 9 - 3,
    size: 5 + Math.random() * 7,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.22,
    alpha: 1,
    shape: Math.random() > 0.35 ? 'rect' : 'circle',
  }));

  let frame = 0;
  function tick() {
    frame += 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = 0;

    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.24;
      p.vx *= 0.99;
      p.rot += p.vrot;
      if (frame > 75) p.alpha -= 0.018;
      if (p.alpha <= 0 || p.y > canvas.height + 40) continue;
      alive += 1;

      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (alive > 0 && frame < 200) {
      requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  requestAnimationFrame(tick);
}
