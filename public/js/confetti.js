/* Celebratory multi-cannon canvas confetti */

const COLORS = ['#E05A47', '#2A7B76', '#D99B26', '#7A5BA8', '#F6C96E', '#4E8B63', '#F48FB1', '#4FC3F7'];

let activePieces = [];
let animId = null;
let frameCount = 0;

function spawnBurst(originX, originY, count, spreadVx, baseVy) {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.random() - 0.5) * spreadVx;
    const speed = 5 + Math.random() * 11;
    activePieces.push({
      x: originX + (Math.random() - 0.5) * 40,
      y: originY + (Math.random() - 0.5) * 20,
      vx: Math.sin(angle) * speed,
      vy: baseVy - Math.random() * 7,
      size: 6 + Math.random() * 8,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      wobble: Math.random() * Math.PI * 2,
      alpha: 1,
      shape: i % 5 === 0 ? 'circle' : 'rect',
    });
  }
}

export function launchConfetti(count = 120, { grand = false } = {}) {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = (canvas.width = window.innerWidth);
  const h = (canvas.height = window.innerHeight);

  if (grand) {
    spawnBurst(w * 0.18, h * 0.62, Math.round(count * 0.45), 1.0, -10);
    spawnBurst(w * 0.82, h * 0.62, Math.round(count * 0.45), 1.0, -10);
    setTimeout(() => {
      if (canvas) spawnBurst(w * 0.5, h * 0.28, Math.round(count * 0.6), 2.4, -7);
    }, 320);
  } else {
    spawnBurst(w * 0.5, h * 0.22, count, 2.2, -5);
  }

  frameCount = 0;
  if (animId) return;

  function tick() {
    frameCount += 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const next = [];
    for (const p of activePieces) {
      p.wobble += 0.12;
      p.x += p.vx + Math.sin(p.wobble) * 0.8;
      p.y += p.vy;
      p.vy += 0.24;
      p.vx *= 0.992;
      p.rot += p.vrot;
      if (frameCount > 95) p.alpha -= 0.015;
      if (p.alpha <= 0 || p.y > canvas.height + 50) continue;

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
      next.push(p);
    }

    activePieces = next;
    if (activePieces.length > 0 && frameCount < 280) {
      animId = requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      activePieces = [];
      animId = null;
    }
  }

  animId = requestAnimationFrame(tick);
}
