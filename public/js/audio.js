/* Shared Web Audio synth kit for Iddaram */

const STORAGE_MUTE = 'iddaram_muted';

class SoundKit {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem(STORAGE_MUTE) === '1';
    } catch (_) {}
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      localStorage.setItem(STORAGE_MUTE, this.muted ? '1' : '0');
    } catch (_) {}
    if (!this.muted) this.pop();
    return this.muted;
  }

  tone(freq, duration = 0.08, type = 'sine', gainVal = 0.09, delay = 0, endFreq = null) {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() { this.tone(520, 0.055, 'triangle', 0.06, 0, 660); }
  pop() { this.tone(660, 0.07, 'sine', 0.08); }
  crossSelf() {
    this.tone(440, 0.12, 'triangle', 0.1, 0, 660);
    this.tone(660, 0.12, 'sine', 0.06, 0.04, 880);
  }
  crossPartner() {
    this.tone(392, 0.13, 'sine', 0.09, 0, 523.25);
  }
  lineComplete() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(f, 0.17, 'triangle', 0.095, i * 0.065);
    });
  }
  drop() { this.tone(240, 0.09, 'triangle', 0.09); this.tone(180, 0.07, 'sine', 0.07, 0.04); }
  hit() { this.tone(180, 0.14, 'sawtooth', 0.07); this.tone(120, 0.16, 'square', 0.05, 0.05); }
  miss() { this.tone(290, 0.15, 'sine', 0.06, 0, 220); }
  score() { this.tone(523.25, 0.09, 'triangle', 0.08); this.tone(659.25, 0.12, 'triangle', 0.09, 0.07); }
  error() { this.tone(210, 0.12, 'sawtooth', 0.06); }
  turnPing() { this.tone(587.33, 0.08, 'sine', 0.06); this.tone(880, 0.12, 'sine', 0.05, 0.07); }
  chatPing() { this.tone(740, 0.07, 'sine', 0.09); this.tone(987.77, 0.11, 'sine', 0.08, 0.065); }
  tick() { this.tone(920, 0.03, 'triangle', 0.035); }
  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(f, 0.18, 'triangle', 0.09, i * 0.09);
    });
  }
  tie() {
    [440, 554.37, 659.25].forEach((f, i) => {
      this.tone(f, 0.16, 'sine', 0.07, i * 0.1);
    });
  }
  lose() {
    [392, 349.23, 311.13].forEach((f, i) => {
      this.tone(f, 0.18, 'sine', 0.06, i * 0.11);
    });
  }
}

export const audio = new SoundKit();

export function haptics(pattern = 18) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch (_) {}
}
