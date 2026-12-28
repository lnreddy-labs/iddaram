/* Live voice chat for Iddaram couples:
 *  1. Attempts direct peer-to-peer WebRTC first (lowest latency, native hardware AEC).
 *     - Uses RTCPeerConnection.getStats() for speaking indicators (avoids Chrome/Safari
 *       WebRTC createMediaStreamSource audio-routing & AEC bugs).
 *     - Handles glare (simultaneous call taps), ICE candidate queueing before SDP offer,
 *       transient disconnect recovery via ICE restart, and mobile autoplay unlock.
 *  2. If direct NAT traversal fails (common on 4G/5G/symmetric NAT without TURN),
 *     automatically switches BOTH sides to a low-latency encrypted Socket.IO PCM16 relay
 *     using AudioWorklet (40 ms frames @ 16 kHz, continuous ring-buffer jitter playback,
 *     anti-aliased resampling, VAD silence suppression) with a clean ScriptProcessor fallback.
 */

const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const RELAY_SAMPLE_RATE = 16000;
const RELAY_CHUNK_SAMPLES = 960; // 60 ms @ 16 kHz (1920 bytes Int16)
const RING_TIMEOUT_MS = 45000;
const OFFERER_RELAY_FALLBACK_MS = 7500;
const ANSWERER_RELAY_FALLBACK_MS = 9500;
const NO_TURN_OFFERER_FALLBACK_MS = 2200; // Fast P2P probe before relay when no TURN server is configured
const NO_TURN_ANSWERER_FALLBACK_MS = 3200;
const NO_TURN_ONE_WAY_WATCHDOG_MS = 2500;
const ONE_WAY_WATCHDOG_MS = 6000;
const ICE_CACHE_TTL_MS = 5 * 60 * 1000;
const HIDDEN_HANGUP_MS = 15000; // Auto-end call if phone stays locked/backgrounded for 15s

const WORKLET_CODE = `
class IddaramCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetRate || 16000;
    this.chunkSamples = opts.chunkSamples || 960;
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.phase = 0;
    this.prevSample = 0;
    this.lpState = 0;
    this.sumSq = 0;
    this.sumCount = 0;
    this.muted = false;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.muted === 'boolean') {
        this.muted = e.data.muted;
        if (this.muted) {
          this.outIdx = 0;
        }
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    // Keep output silent (explicit zero fill so WebKit keeps pulling this node)
    const out = outputs[0] && outputs[0][0];
    if (out) out.fill(0);
    if (!input || input.length === 0) return true;
    if (this.muted) return true;

    const inRate = sampleRate;
    const step = inRate / this.targetRate;
    // Simple 1-pole low-pass cutoff (~6.5 kHz) to prevent aliasing when downsampling
    const alpha = inRate > this.targetRate ? Math.min(0.85, (this.targetRate * 0.42) / inRate * 2 * Math.PI / (1 + (this.targetRate * 0.42) / inRate * 2 * Math.PI)) : 1;

    const filtered = new Float32Array(input.length);
    let lp = this.lpState;
    for (let i = 0; i < input.length; i += 1) {
      lp += alpha * (input[i] - lp);
      filtered[i] = lp;
    }
    this.lpState = lp;

    while (this.phase < filtered.length) {
      const idx0 = Math.floor(this.phase);
      const frac = this.phase - idx0;
      const s0 = idx0 >= 0 ? filtered[idx0] : this.prevSample;
      const s1 = idx0 + 1 < filtered.length ? filtered[idx0 + 1] : filtered[filtered.length - 1];
      const val = s0 + (s1 - s0) * frac;
      const clamped = val > 1 ? 1 : val < -1 ? -1 : val;
      this.sumSq += clamped * clamped;
      this.sumCount += 1;
      this.outBuf[this.outIdx] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      this.outIdx += 1;

      if (this.outIdx >= this.chunkSamples) {
        const rms = Math.sqrt(this.sumSq / Math.max(1, this.sumCount));
        // Always stream continuously while unmuted — never drop quiet phone mics via VAD!
        const copy = new Int16Array(this.outBuf);
        this.port.postMessage({ pcm: copy.buffer, rms }, [copy.buffer]);
        this.outIdx = 0;
        this.sumSq = 0;
        this.sumCount = 0;
      }
      this.phase += step;
    }

    this.prevSample = filtered[filtered.length - 1];
    this.phase -= filtered.length;
    return true;
  }
}

class IddaramPlayerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.inRate = opts.sampleRate || 16000;
    this.capacity = 16384; // power of 2 (~1 sec @ 16 kHz)
    this.mask = this.capacity - 1;
    this.ring = new Float32Array(this.capacity);
    this.readPos = 0;
    this.writePos = 0;
    this.buffered = 0;
    this.frac = 0;
    this.playing = false;
    this.lastOut = 0;
    this.targetJitter = Math.round(this.inRate * 0.08); // 80 ms jitter cushion
    this.maxBuffer = Math.round(this.inRate * 0.36);    // 360 ms max lag cap

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.reset) {
        this.readPos = 0;
        this.writePos = 0;
        this.buffered = 0;
        this.frac = 0;
        this.playing = false;
        this.lastOut = 0;
        return;
      }
      if (msg.sampleRate && msg.sampleRate >= 8000 && msg.sampleRate <= 48000) {
        this.inRate = msg.sampleRate;
        this.targetJitter = Math.round(this.inRate * 0.08);
        this.maxBuffer = Math.round(this.inRate * 0.36);
      }
      if (msg.pcm) {
        const samples = new Int16Array(msg.pcm);
        for (let i = 0; i < samples.length; i += 1) {
          // Gentle 1.6x boost with soft saturation so quiet phone mics remain clearly audible
          const boosted = (samples[i] / 0x8000) * 1.6;
          this.ring[this.writePos] = Math.tanh(boosted);
          this.writePos = (this.writePos + 1) & this.mask;
        }
        this.buffered = Math.min(this.capacity - 1, this.buffered + samples.length);
        // Prevent lag buildup after network bursts: snap smoothly near targetJitter
        if (this.buffered > this.maxBuffer) {
          const skip = this.buffered - this.targetJitter;
          this.readPos = (this.readPos + skip) & this.mask;
          this.buffered -= skip;
          this.frac = 0;
        }
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;

    if (!this.playing) {
      if (this.buffered >= this.targetJitter) {
        this.playing = true;
      } else {
        for (let i = 0; i < out.length; i += 1) {
          this.lastOut *= 0.92;
          out[i] = this.lastOut;
        }
        return true;
      }
    }

    const step = this.inRate / sampleRate;
    for (let i = 0; i < out.length; i += 1) {
      if (this.buffered < 2) {
        this.playing = false;
        this.lastOut *= 0.9;
        out[i] = this.lastOut;
        continue;
      }
      const s0 = this.ring[this.readPos];
      const s1 = this.ring[(this.readPos + 1) & this.mask];
      const sample = s0 + (s1 - s0) * this.frac;
      out[i] = sample;
      this.lastOut = sample;
      this.frac += step;
      while (this.frac >= 1 && this.buffered > 0) {
        this.frac -= 1;
        this.readPos = (this.readPos + 1) & this.mask;
        this.buffered -= 1;
      }
    }
    return true;
  }
}

registerProcessor('iddaram-capture', IddaramCaptureProcessor);
registerProcessor('iddaram-player', IddaramPlayerProcessor);
`;

function serializeSdp(desc) {
  if (!desc) return null;
  return { type: desc.type, sdp: desc.sdp };
}

function serializeCandidate(cand) {
  if (!cand) return null;
  if (typeof cand.toJSON === 'function') return cand.toJSON();
  return {
    candidate: cand.candidate,
    sdpMid: cand.sdpMid,
    sdpMLineIndex: cand.sdpMLineIndex,
    usernameFragment: cand.usernameFragment,
  };
}

function toAlignedInt16(raw) {
  if (!raw) return null;
  let bytes = null;
  if (raw instanceof ArrayBuffer) {
    bytes = new Uint8Array(raw);
  } else if (ArrayBuffer.isView(raw)) {
    bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  } else if (raw.type === 'Buffer' && Array.isArray(raw.data)) {
    bytes = new Uint8Array(raw.data);
  } else if (Array.isArray(raw)) {
    bytes = new Uint8Array(raw);
  }
  if (!bytes || bytes.byteLength < 2) return null;
  const evenLen = bytes.byteLength - (bytes.byteLength % 2);
  const aligned = new ArrayBuffer(evenLen);
  new Uint8Array(aligned).set(bytes.subarray(0, evenLen));
  return new Int16Array(aligned);
}

function downsampleToInt16(float32, inputRate, targetRate) {
  if (inputRate === targetRate) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i += 1) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / targetRate;
  const outLen = Math.max(1, Math.round(float32.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(float32.length - 1, i0 + 1);
    const frac = pos - i0;
    const sample = float32[i0] + (float32[i1] - float32[i0]) * frac;
    const s = Math.max(-1, Math.min(1, sample));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export class VoiceChat {
  constructor({ socket, audioEl, getRoomAuth, onChange, onToast, onChime, onAuthRequired }) {
    this.socket = socket;
    this.audioEl = audioEl;
    this.getRoomAuth = getRoomAuth || (() => ({}));
    this.onChange = onChange || (() => {});
    this.onToast = onToast || (() => {});
    this.onChime = onChime || (() => {});
    this.onAuthRequired = onAuthRequired || (() => {});

    this.status = 'idle'; // 'idle' | 'requesting' | 'calling' | 'ringing' | 'connecting' | 'connected'
    this.mode = 'p2p'; // 'p2p' | 'relay'
    this.muted = false;
    this.partnerMuted = false;
    this.localSpeaking = false;
    this.partnerSpeaking = false;
    this.audioBlocked = false;
    this.callerName = '';
    this.elapsedSec = 0;

    this.callSessionId = 0;
    this.autoAcceptAfterMic = false;
    this.pc = null;
    this.localStream = null;
    this.remoteStream = null;
    this.pendingIce = [];
    this.iceServers = DEFAULT_ICE;
    this.hasTurn = false;
    this.iceLoadedAt = 0;
    this._iceFetchPromise = null;
    this.isOfferer = false;
    this.iceRestartAttempted = false;

    this.connectingTimer = null;
    this.disconnectTimer = null;
    this.ringTimer = null;
    this.timerInterval = null;
    this.statsInterval = null;

    this.relayCtx = null;
    this.workletLoadedCtx = null;
    this.workletLoadingPromise = null;
    this.workletLoadingCtx = null;
    this.relaySource = null;
    this.relayCaptureNode = null;
    this.relayPlayerNode = null;
    this.relayProcessor = null;
    this.relaySilentGain = null;
    this.relayNextPlayTime = 0;
    this.relayScheduledNodes = [];
    this.relaySampleBuf = [];
    this.relayHangFrames = 0;
    this.relayActive = false;
    this.relayStarting = false;
    this.speakDecayTimer = null;
    this.localSpeakDecayTimer = null;
    this.p2pConnectedAt = 0;
    this.p2pInboundBytes = 0;
    this.relayResumeCheckTimer = null;
    this.hiddenHangupTimer = null;
    this.hiddenAutoMuted = false;
    this.hiddenAt = 0;

    this._onVisibilityChange = () => {
      if (document.hidden) {
        this._handleHidden();
      } else {
        this._handleVisible();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    // Immediately release mic and notify partner if tab/app is closed
    this._onPageHide = () => {
      if (this.status !== 'idle') {
        this.hangup(true);
      }
    };
    window.addEventListener('pagehide', this._onPageHide);
    window.addEventListener('beforeunload', this._onPageHide);

    // Any tap anywhere on the page during an active call unlocks/resumes audio on iOS/Android
    this._onUserGesture = () => {
      if (this.status !== 'connected' && this.status !== 'connecting') return;
      const needsAudioEl = Boolean(this.audioEl && this.remoteStream && !this.relayActive && this.audioEl.paused);
      const needsCtx = Boolean(this.relayCtx && this.relayCtx.state !== 'running' && this.relayCtx.state !== 'closed');
      if (this.audioBlocked || needsAudioEl || needsCtx) {
        this.unlockPlayback();
      }
    };
    document.addEventListener('pointerdown', this._onUserGesture, { passive: true });
    document.addEventListener('touchend', this._onUserGesture, { passive: true });

    this._bindSocket();
  }

  _auth(extra = {}) {
    const auth = this.getRoomAuth() || {};
    return { code: auth.code, token: auth.token, ...extra };
  }

  _mySeat() {
    const auth = this.getRoomAuth() || {};
    return typeof auth.seat === 'number' ? auth.seat : null;
  }

  _emitChange() {
    this.onChange({
      status: this.status,
      mode: this.mode,
      muted: this.muted,
      partnerMuted: this.partnerMuted,
      localSpeaking: this.localSpeaking,
      partnerSpeaking: this.partnerSpeaking,
      audioBlocked: this.audioBlocked,
      callerName: this.callerName,
      elapsedSec: this.elapsedSec,
    });
  }

  prefetchIceServers() {
    this._loadIceServers().catch(() => {});
  }

  async _loadIceServers() {
    if (this.iceLoadedAt && Date.now() - this.iceLoadedAt < ICE_CACHE_TTL_MS) {
      return;
    }
    if (this._iceFetchPromise) {
      return this._iceFetchPromise;
    }
    this._iceFetchPromise = (async () => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = ctrl ? setTimeout(() => ctrl.abort(), 1000) : null;
      try {
        const res = await fetch('/api/ice', ctrl ? { signal: ctrl.signal } : undefined);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            this.iceServers = data.iceServers;
            this.hasTurn = this.iceServers.some((s) => {
              const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
              return urls.some((u) => typeof u === 'string' && /^turns?:/i.test(u));
            });
            this.iceLoadedAt = Date.now();
          }
        }
      } catch (_) {
      } finally {
        if (timeout) clearTimeout(timeout);
        this._iceFetchPromise = null;
      }
    })();
    return this._iceFetchPromise;
  }

  _isSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  _ensureRelayContext() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      if (!this.relayCtx || this.relayCtx.state === 'closed') {
        this.relayCtx = new AC();
        this.workletLoadedCtx = null;
        this.workletLoadingCtx = null;
        this.workletLoadingPromise = null;
        this.relayCtx.onstatechange = () => {
          if (!this.relayCtx) return;
          if (this.relayCtx.state === 'running' && this.audioBlocked && this.relayActive) {
            this.audioBlocked = false;
            this._emitChange();
          }
        };
      }
      return this.relayCtx;
    } catch (_) {
      return null;
    }
  }

  _resumeAudioOutputs() {
    if (this.audioEl && this.remoteStream && !this.relayActive) {
      this.audioEl.muted = false;
      this.audioEl.volume = 1;
      this.audioEl.play().then(() => {
        if (this.audioBlocked) {
          this.audioBlocked = false;
          this._emitChange();
        }
      }).catch(() => {
        if (!this.audioBlocked) {
          this.audioBlocked = true;
          this._emitChange();
        }
      });
    }
    if (this.relayCtx && this.relayCtx.state !== 'running' && this.relayCtx.state !== 'closed') {
      this.relayCtx.resume().then(() => {
        if (this.audioBlocked) {
          this.audioBlocked = false;
          this._emitChange();
        }
      }).catch(() => {
        if (this.relayActive && !this.audioBlocked) {
          this.audioBlocked = true;
          this._emitChange();
        }
      });
    }
  }

  unlockPlayback() {
    // Called inside user tap gestures so iOS Safari & mobile Chrome unlock BOTH <audio> and AudioContext
    if (this.audioEl) {
      try {
        this.audioEl.muted = false;
        this.audioEl.volume = 1;
        this.audioEl.playsInline = true;
        this.audioEl.autoplay = true;
        if (this.remoteStream) {
          this.audioEl.play().then(() => {
            if (this.audioBlocked) {
              this.audioBlocked = false;
              this._emitChange();
            }
          }).catch(() => {});
        }
      } catch (_) {}
    }

    const ctx = this._ensureRelayContext();
    if (ctx && ctx.state !== 'running') {
      ctx.resume().then(() => {
        if (this.audioBlocked) {
          this.audioBlocked = false;
          this._emitChange();
        }
      }).catch(() => {});
    } else if (ctx && ctx.state === 'running' && this.audioBlocked) {
      this.audioBlocked = false;
      this._emitChange();
    }
  }

  async _acquireMic(sessionId) {
    if (!this._isSupported()) {
      this.onToast('Voice chat needs HTTPS and a browser with microphone support.');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      // If user hung up or restarted while permission prompt was open, stop tracks immediately
      if (sessionId !== this.callSessionId) {
        for (const t of stream.getTracks()) {
          try { t.stop(); } catch (_) {}
        }
        return null;
      }
      this.localStream = stream;
      this.muted = false;
      // On iOS Safari, getUserMedia switches AVAudioSession to playAndRecord, which can interrupt AudioContext
      if (this.relayCtx && this.relayCtx.state !== 'running' && this.relayCtx.state !== 'closed') {
        this.relayCtx.resume().catch(() => {});
      }
      return stream;
    } catch (err) {
      if (sessionId !== this.callSessionId) return null;
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      const notFound = err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError';
      this.onToast(
        denied
          ? 'Microphone access denied — enable it in browser settings.'
          : notFound
            ? 'No microphone detected on this device.'
            : 'Could not access microphone.'
      );
      return null;
    }
  }

  _clearTimers() {
    if (this.connectingTimer) {
      clearTimeout(this.connectingTimer);
      this.connectingTimer = null;
    }
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (this.ringTimer) {
      clearTimeout(this.ringTimer);
      this.ringTimer = null;
    }
    if (this.hiddenHangupTimer) {
      clearTimeout(this.hiddenHangupTimer);
      this.hiddenHangupTimer = null;
    }
    this.hiddenAt = 0;
    this.hiddenAutoMuted = false;
  }

  _handleHidden() {
    if (this.status !== 'calling' && this.status !== 'connecting' && this.status !== 'connected') {
      return;
    }
    this.hiddenAt = Date.now();

    // Privacy-first: hard-mute mic immediately (0 ms) when phone locks or tab hides
    if (!this.muted) {
      this.muted = true;
      this.hiddenAutoMuted = true;
      this.localSpeaking = false;
      if (this.localStream) {
        for (const track of this.localStream.getAudioTracks()) {
          track.enabled = false;
        }
      }
      if (this.relayCaptureNode) {
        try { this.relayCaptureNode.port.postMessage({ muted: true }); } catch (_) {}
      }
      this.socket.emit('voice:mute', this._auth({ muted: true }));
      this._emitChange();
    }

    if (this.hiddenHangupTimer) clearTimeout(this.hiddenHangupTimer);
    this.hiddenHangupTimer = setTimeout(() => {
      this.hiddenHangupTimer = null;
      if (document.hidden && (this.status === 'calling' || this.status === 'connecting' || this.status === 'connected')) {
        this.hangup(true);
      }
    }, HIDDEN_HANGUP_MS);
  }

  _handleVisible() {
    if (this.hiddenHangupTimer) {
      clearTimeout(this.hiddenHangupTimer);
      this.hiddenHangupTimer = null;
    }
    const awayMs = this.hiddenAt ? Date.now() - this.hiddenAt : 0;
    this.hiddenAt = 0;

    if (this.status !== 'calling' && this.status !== 'connecting' && this.status !== 'connected') {
      this.hiddenAutoMuted = false;
      return;
    }

    // Mobile OSes often freeze JS timers while locked — enforce 15s cutoff by wall-clock time too
    if (awayMs >= HIDDEN_HANGUP_MS) {
      this.hiddenAutoMuted = false;
      this.hangup(true);
      this.onToast('🔒 Voice chat ended while phone was locked.');
      return;
    }

    if (this.status === 'connected' || this.status === 'connecting') {
      this._resumeAudioOutputs();
    }
    if (this.hiddenAutoMuted) {
      this.hiddenAutoMuted = false;
      this.onToast('🔒 Mic muted while away — tap 🎤 to unmute.');
    }
  }

  _startConnectingTimeout() {
    if (this.connectingTimer) {
      clearTimeout(this.connectingTimer);
      this.connectingTimer = null;
    }
    const waitMs = this.hasTurn
      ? (this.isOfferer ? OFFERER_RELAY_FALLBACK_MS : ANSWERER_RELAY_FALLBACK_MS)
      : (this.isOfferer ? NO_TURN_OFFERER_FALLBACK_MS : NO_TURN_ANSWERER_FALLBACK_MS);
    this.connectingTimer = setTimeout(() => {
      if (this.status === 'connecting' && !this.relayActive && !this.relayStarting) {
        this._enterRelayMode(true);
      }
    }, waitMs);
  }

  _startRingTimeout() {
    if (this.ringTimer) clearTimeout(this.ringTimer);
    this.ringTimer = setTimeout(() => {
      if (this.status === 'calling') {
        this.onToast('No answer — voice invite timed out.');
        this.hangup(true);
      }
    }, RING_TIMEOUT_MS);
  }

  _markConnected(mode = 'p2p') {
    if (this.status === 'connected' && this.mode === mode) return;
    if (this.connectingTimer) {
      clearTimeout(this.connectingTimer);
      this.connectingTimer = null;
    }
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    const wasConnected = this.status === 'connected';
    this.mode = mode;
    this.status = 'connected';
    this._startTimer();
    if (mode === 'p2p') {
      this._startP2pStatsMeter();
    } else {
      this._stopP2pStatsMeter();
    }
    if (!wasConnected) {
      this.onToast('🎙️ Voice chat connected!');
    }
    this._emitChange();
  }

  _setLocalSpeaking(speaking) {
    if (speaking) {
      if (!this.localSpeaking) {
        this.localSpeaking = true;
        this._emitChange();
      }
      clearTimeout(this.localSpeakDecayTimer);
      this.localSpeakDecayTimer = setTimeout(() => {
        if (this.localSpeaking) {
          this.localSpeaking = false;
          this._emitChange();
        }
      }, 280);
    }
  }

  _setPartnerSpeaking(speaking) {
    if (speaking) {
      if (!this.partnerSpeaking) {
        this.partnerSpeaking = true;
        this._emitChange();
      }
      clearTimeout(this.speakDecayTimer);
      this.speakDecayTimer = setTimeout(() => {
        if (this.partnerSpeaking) {
          this.partnerSpeaking = false;
          this._emitChange();
        }
      }, 320);
    }
  }

  /* -------- Universal Cross-Network 16 kHz PCM16 Audio Relay -------- */

  _preloadWorklet() {
    if (this.relayCtx && this.relayCtx.state !== 'closed') {
      this._ensureWorkletLoaded(this.relayCtx).catch(() => {});
    }
  }

  async _ensureWorkletLoaded(ctx) {
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
    if (this.workletLoadedCtx === ctx) return true;
    if (this.workletLoadingCtx === ctx && this.workletLoadingPromise) {
      return this.workletLoadingPromise;
    }
    const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    this.workletLoadingCtx = ctx;
    this.workletLoadingPromise = ctx.audioWorklet
      .addModule(url)
      .then(() => {
        this.workletLoadedCtx = ctx;
        return true;
      })
      .catch(() => false)
      .finally(() => {
        URL.revokeObjectURL(url);
        if (this.workletLoadingCtx === ctx) {
          this.workletLoadingCtx = null;
          this.workletLoadingPromise = null;
        }
      });
    return this.workletLoadingPromise;
  }

  async _enterRelayMode(notifyPartner = false) {
    if (this.relayActive || this.relayStarting || !this.localStream) return;
    if (this.status !== 'connecting' && this.status !== 'connected') return;

    const sessionId = this.callSessionId;
    this.relayStarting = true;
    this._closePeerOnly();
    this._stopP2pStatsMeter();
    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.srcObject = null;
      } catch (_) {}
    }

    if (notifyPartner) {
      this.socket.emit('voice:relayStart', this._auth({ sampleRate: RELAY_SAMPLE_RATE }));
    }

    const ctx = this._ensureRelayContext();
    if (!ctx) {
      this.relayStarting = false;
      this.onToast('Your browser does not support voice audio.');
      this.hangup(true);
      return;
    }

    try {
      if (ctx.state !== 'running') {
        ctx.resume().catch(() => {
          this.audioBlocked = true;
          this._emitChange();
        });
        // iOS Safari may hang resume() silently outside a user gesture; check state after 500ms
        clearTimeout(this.relayResumeCheckTimer);
        this.relayResumeCheckTimer = setTimeout(() => {
          if (this.relayActive && this.relayCtx && this.relayCtx.state !== 'running' && !this.audioBlocked) {
            this.audioBlocked = true;
            this._emitChange();
          }
        }, 500);
      }

      const hasWorklet = await this._ensureWorkletLoaded(ctx);
      if (sessionId !== this.callSessionId || !this.localStream) {
        this.relayStarting = false;
        return;
      }

      this.relayActive = true;
      this.relayStarting = false;
      this.relayNextPlayTime = 0;
      this.relaySampleBuf = [];
      this.relayHangFrames = 0;

      const src = ctx.createMediaStreamSource(this.localStream);
      this.relaySource = src;

      if (hasWorklet) {
        // Dedicated audio-thread capture & continuous ring-buffer player (zero clicks / overlap)
        const captureNode = new AudioWorkletNode(ctx, 'iddaram-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
          processorOptions: {
            targetRate: RELAY_SAMPLE_RATE,
            chunkSamples: RELAY_CHUNK_SAMPLES,
          },
        });
        captureNode.port.postMessage({ muted: this.muted });
        captureNode.port.onmessage = (e) => {
          if (!this.relayActive || this.muted) return;
          const msg = e.data;
          if (!msg) return;
          if (msg.rms > 0.014) this._setLocalSpeaking(true);
          if (msg.pcm && this.socket.connected) {
            this.socket.volatile.emit(
              'voice:pcm',
              this._auth({ pcm: msg.pcm, sampleRate: RELAY_SAMPLE_RATE })
            );
          }
        };

        // Tiny non-zero gain keeps WebKit/iOS Safari pulling the AudioWorklet graph continuously
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0.00001;
        src.connect(captureNode);
        captureNode.connect(silentGain);
        silentGain.connect(ctx.destination);

        const playerNode = new AudioWorkletNode(ctx, 'iddaram-player', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
          processorOptions: { sampleRate: RELAY_SAMPLE_RATE },
        });
        playerNode.connect(ctx.destination);

        this.relayCaptureNode = captureNode;
        this.relayPlayerNode = playerNode;
        this.relaySilentGain = silentGain;
      } else {
        // Fallback for older browsers without AudioWorklet
        const processor = ctx.createScriptProcessor(2048, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0.00001;

        processor.onaudioprocess = (e) => {
          if (!this.relayActive || this.muted) return;
          const input = e.inputBuffer.getChannelData(0);

          let sumSq = 0;
          for (let i = 0; i < input.length; i += 4) sumSq += input[i] * input[i];
          const rms = Math.sqrt(sumSq / Math.max(1, input.length / 4));
          if (rms > 0.014) this._setLocalSpeaking(true);

          const pcmChunk = downsampleToInt16(input, ctx.sampleRate, RELAY_SAMPLE_RATE);
          for (let i = 0; i < pcmChunk.length; i += 1) {
            this.relaySampleBuf.push(pcmChunk[i]);
          }
          while (this.relaySampleBuf.length >= RELAY_CHUNK_SAMPLES) {
            const slice = this.relaySampleBuf.splice(0, RELAY_CHUNK_SAMPLES);
            const packet = new Int16Array(slice);
            if (this.socket.connected) {
              this.socket.volatile.emit(
                'voice:pcm',
                this._auth({ pcm: packet.buffer, sampleRate: RELAY_SAMPLE_RATE })
              );
            }
          }
        };

        src.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);

        window.__iddaramVoiceNode = processor;
        this.relayProcessor = processor;
        this.relaySilentGain = silentGain;
      }

      this._markConnected('relay');
    } catch (err) {
      this.relayStarting = false;
      console.warn('[voice] relay start failed:', err);
      this.onToast('Could not start voice audio — check microphone permissions.');
      this.hangup(true);
    }
  }

  _playRelayPcm(rawBuffer, sampleRate = RELAY_SAMPLE_RATE) {
    if (this.status !== 'connecting' && this.status !== 'connected') return;
    if (!this.relayActive && !this.relayStarting && this.localStream) {
      this._enterRelayMode(false);
    }
    if (!this.relayCtx || this.partnerMuted) return;

    try {
      const ctx = this.relayCtx;
      if (ctx.state !== 'running') {
        ctx.resume().catch(() => {});
        if (!this.audioBlocked) {
          this.audioBlocked = true;
          this._emitChange();
        }
        return;
      }
      if (this.audioBlocked) {
        this.audioBlocked = false;
        this._emitChange();
      }

      const int16 = toAlignedInt16(rawBuffer);
      if (!int16 || int16.length === 0) return;

      let sumSq = 0;
      for (let i = 0; i < int16.length; i += 4) {
        const s = int16[i] / 0x8000;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, int16.length / 4));
      if (rms > 0.012) this._setPartnerSpeaking(true);

      const safeRate = Math.max(8000, Math.min(48000, Number(sampleRate) || RELAY_SAMPLE_RATE));

      if (this.relayPlayerNode) {
        this.relayPlayerNode.port.postMessage(
          { pcm: int16.buffer, sampleRate: safeRate },
          [int16.buffer]
        );
        return;
      }

      // Non-overlapping fallback playback for browsers without AudioWorklet
      const float32 = new Float32Array(int16.length);
      const fadeSamples = Math.min(32, Math.floor(int16.length / 4));
      for (let i = 0; i < int16.length; i += 1) {
        let s = Math.tanh((int16[i] / 0x8000) * 1.6);
        if (i < fadeSamples) s *= i / fadeSamples;
        else if (i >= int16.length - fadeSamples) s *= (int16.length - 1 - i) / fadeSamples;
        float32[i] = s;
      }

      const now = ctx.currentTime;
      // If queued audio grew too far ahead, stop stale nodes first so voices NEVER overlap
      if (this.relayNextPlayTime > now + 0.45) {
        this._stopFallbackScheduledNodes();
        this.relayNextPlayTime = now + 0.06;
      } else if (this.relayNextPlayTime < now) {
        this.relayNextPlayTime = now + 0.04;
      }

      const audioBuf = ctx.createBuffer(1, float32.length, safeRate);
      audioBuf.getChannelData(0).set(float32);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);
      src.onended = () => {
        const idx = this.relayScheduledNodes.indexOf(src);
        if (idx >= 0) this.relayScheduledNodes.splice(idx, 1);
      };
      this.relayScheduledNodes.push(src);
      src.start(this.relayNextPlayTime);
      this.relayNextPlayTime += audioBuf.duration;
    } catch (_) {}
  }

  _stopFallbackScheduledNodes() {
    while (this.relayScheduledNodes.length > 0) {
      const node = this.relayScheduledNodes.pop();
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch (_) {}
    }
  }

  _stopRelay() {
    this.relayActive = false;
    this.relayStarting = false;
    this.relaySampleBuf = [];
    this.relayHangFrames = 0;
    this.relayNextPlayTime = 0;
    this.audioBlocked = false;
    clearTimeout(this.relayResumeCheckTimer);
    clearTimeout(this.speakDecayTimer);
    clearTimeout(this.localSpeakDecayTimer);
    this._stopFallbackScheduledNodes();

    if (this.relayCaptureNode) {
      try {
        this.relayCaptureNode.port.onmessage = null;
        this.relayCaptureNode.disconnect();
      } catch (_) {}
      this.relayCaptureNode = null;
    }
    if (this.relayPlayerNode) {
      try {
        this.relayPlayerNode.port.postMessage({ reset: true });
        this.relayPlayerNode.disconnect();
      } catch (_) {}
      this.relayPlayerNode = null;
    }
    if (this.relayProcessor) {
      try {
        this.relayProcessor.onaudioprocess = null;
        this.relayProcessor.disconnect();
      } catch (_) {}
      this.relayProcessor = null;
    }
    if (window.__iddaramVoiceNode) {
      window.__iddaramVoiceNode = null;
    }
    if (this.relaySource) {
      try { this.relaySource.disconnect(); } catch (_) {}
      this.relaySource = null;
    }
    if (this.relaySilentGain) {
      try { this.relaySilentGain.disconnect(); } catch (_) {}
      this.relaySilentGain = null;
    }
  }

  /* -------- WebRTC P2P Path -------- */

  _createPeer() {
    this._closePeerOnly();
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });
    this.pc = pc;
    this.iceRestartAttempted = false;
    // NOTE: Do NOT wipe this.pendingIce here! Candidates can arrive before voice:offer creates pc.

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && !this.relayActive) {
        this.socket.emit('voice:ice', this._auth({ candidate: serializeCandidate(e.candidate) }));
      }
    };

    pc.ontrack = (e) => {
      if (this.relayActive) return;
      const stream = e.streams && e.streams[0] ? e.streams[0] : new MediaStream([e.track]);
      this.remoteStream = stream;
      if (this.audioEl) {
        try { this.audioEl.removeAttribute('src'); } catch (_) {}
        this.audioEl.srcObject = stream;
        this.audioEl.muted = false;
        this.audioEl.volume = 1;
        this.audioEl.play().then(() => {
          if (this.audioBlocked) {
            this.audioBlocked = false;
            this._emitChange();
          }
        }).catch(() => {
          this.audioBlocked = true;
          this._emitChange();
        });
      }
    };

    const handleState = (st) => {
      if (!this.pc || this.pc !== pc || this.relayActive || this.relayStarting) return;
      if (st === 'connected' || st === 'completed') {
        if (this.disconnectTimer) {
          clearTimeout(this.disconnectTimer);
          this.disconnectTimer = null;
        }
        this.iceRestartAttempted = false;
        this._markConnected('p2p');
      } else if (st === 'failed') {
        this._enterRelayMode(true);
      } else if (st === 'disconnected') {
        this._handleP2pDisconnected();
      }
    };

    pc.oniceconnectionstatechange = () => handleState(pc.iceConnectionState);
    pc.onconnectionstatechange = () => handleState(pc.connectionState);
    return pc;
  }

  _handleP2pDisconnected() {
    if (this.disconnectTimer || this.relayActive || this.relayStarting) return;
    const sessionId = this.callSessionId;
    this.disconnectTimer = setTimeout(async () => {
      this.disconnectTimer = null;
      if (sessionId !== this.callSessionId || this.relayActive || !this.pc) return;
      const st = this.pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') return;

      // Try one ICE restart as offerer before switching both sides to relay
      if (this.isOfferer && !this.iceRestartAttempted && this.pc.signalingState === 'stable') {
        this.iceRestartAttempted = true;
        try {
          const offer = await this.pc.createOffer({ iceRestart: true, offerToReceiveAudio: true });
          if (sessionId !== this.callSessionId || !this.pc || this.relayActive) return;
          await this.pc.setLocalDescription(offer);
          this.socket.emit('voice:offer', this._auth({ sdp: serializeSdp(this.pc.localDescription) }));
          this.disconnectTimer = setTimeout(() => {
            this.disconnectTimer = null;
            if (sessionId === this.callSessionId && !this.relayActive && this.pc) {
              const cur = this.pc.iceConnectionState;
              if (cur !== 'connected' && cur !== 'completed') {
                this._enterRelayMode(true);
              }
            }
          }, 4000);
          return;
        } catch (_) {}
      }

      this._enterRelayMode(true);
    }, this.hasTurn ? (this.isOfferer ? 3000 : 5500) : (this.isOfferer ? 1500 : 2500));
  }

  async _flushPendingIce() {
    if (!this.pc || !this.pc.remoteDescription) return;
    while (this.pendingIce.length > 0) {
      const cand = this.pendingIce.shift();
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (_) {}
    }
  }

  _startTimer() {
    if (this.timerInterval) return;
    this.elapsedSec = 0;
    this.timerInterval = setInterval(() => {
      this.elapsedSec += 1;
      this._emitChange();
    }, 1000);
  }

  _stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    this.elapsedSec = 0;
  }

  /* Speaking indicators + one-way audio watchdog in P2P mode via pc.getStats() */
  _startP2pStatsMeter() {
    this._stopP2pStatsMeter();
    this.p2pConnectedAt = Date.now();
    this.p2pInboundBytes = 0;
    this.statsInterval = setInterval(async () => {
      if (!this.pc || this.relayActive || this.status !== 'connected') return;
      try {
        const stats = await this.pc.getStats();
        let localLevel = 0;
        let remoteLevel = 0;
        let inboundBytes = 0;
        stats.forEach((s) => {
          if (s.type === 'media-source' && s.kind === 'audio' && typeof s.audioLevel === 'number') {
            localLevel = Math.max(localLevel, s.audioLevel);
          }
          if ((s.type === 'inbound-rtp' || s.type === 'track') && (s.kind === 'audio' || s.mediaType === 'audio')) {
            if (typeof s.audioLevel === 'number') {
              remoteLevel = Math.max(remoteLevel, s.audioLevel);
            }
            if (s.type === 'inbound-rtp' && typeof s.bytesReceived === 'number') {
              inboundBytes = Math.max(inboundBytes, s.bytesReceived);
            }
          }
        });
        this.p2pInboundBytes = inboundBytes;

        // One-way P2P watchdog: if connected with zero inbound audio bytes while partner isn't muted,
        // automatically switch BOTH sides to universal relay so one-way NAT never leaves a player deaf!
        const oneWayLimitMs = this.hasTurn ? ONE_WAY_WATCHDOG_MS : NO_TURN_ONE_WAY_WATCHDOG_MS;
        if (
          !this.partnerMuted &&
          inboundBytes === 0 &&
          this.p2pConnectedAt > 0 &&
          Date.now() - this.p2pConnectedAt > oneWayLimitMs
        ) {
          this._enterRelayMode(true);
          return;
        }

        // If remote <audio> somehow paused on mobile, surface the unblock button immediately
        if (this.audioEl && this.remoteStream && this.audioEl.paused && !this.audioBlocked) {
          this.audioBlocked = true;
          this._emitChange();
        }

        const lSpeak = !this.muted && localLevel > 0.025;
        const rSpeak = !this.partnerMuted && remoteLevel > 0.02;
        if (lSpeak !== this.localSpeaking || rSpeak !== this.partnerSpeaking) {
          this.localSpeaking = lSpeak;
          this.partnerSpeaking = rSpeak;
          this._emitChange();
        }
      } catch (_) {}
    }, 200);
  }

  _stopP2pStatsMeter() {
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  _closePeerOnly() {
    if (this.connectingTimer) {
      clearTimeout(this.connectingTimer);
      this.connectingTimer = null;
    }
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (this.pc) {
      try {
        this.pc.onicecandidate = null;
        this.pc.ontrack = null;
        this.pc.onconnectionstatechange = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.close();
      } catch (_) {}
      this.pc = null;
    }
  }

  _cleanupMedia() {
    this._clearTimers();
    this._stopRelay();
    this._stopP2pStatsMeter();
    this._stopTimer();
    this._closePeerOnly();
    this.pendingIce = [];
    this.autoAcceptAfterMic = false;
    this.localSpeaking = false;
    this.partnerSpeaking = false;
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try { track.stop(); } catch (_) {}
      }
      this.localStream = null;
    }
    this.remoteStream = null;
    this.isOfferer = false;
    this.iceRestartAttempted = false;
    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.srcObject = null;
      } catch (_) {}
    }
  }

  async startCall() {
    if (this.status !== 'idle') return;
    this.callSessionId += 1;
    const sessionId = this.callSessionId;
    this.autoAcceptAfterMic = false;
    this.pendingIce = [];

    this.status = 'requesting';
    this._emitChange();
    this.unlockPlayback();
    this._preloadWorklet();

    const [stream] = await Promise.all([this._acquireMic(sessionId), this._loadIceServers()]);
    if (sessionId !== this.callSessionId) return;
    if (!stream) {
      this.status = 'idle';
      this._emitChange();
      return;
    }

    // Glare: partner invited us while our mic prompt was open -> join seamlessly!
    if (this.autoAcceptAfterMic) {
      this.autoAcceptAfterMic = false;
      this.status = 'connecting';
      this.mode = 'p2p';
      this.isOfferer = false;
      this.partnerMuted = false;
      this._startConnectingTimeout();
      this._emitChange();
      this.socket.emit('voice:accept', this._auth());
      return;
    }

    this.status = 'calling';
    this.mode = 'p2p';
    this.isOfferer = true;
    this.partnerMuted = false;
    this._startRingTimeout();
    this._emitChange();
    this.socket.emit('voice:invite', this._auth(), (res) => {
      if (sessionId !== this.callSessionId) return;
      if (res && res.ok === false) {
        if (res.code === 'AUTH_REQUIRED') {
          this.onToast(res.error || 'Sign in with Google to use live voice.');
          this.hangup(false);
          this.onAuthRequired();
          return;
        }
        this.onToast('Partner is not in the room yet.');
        this.hangup(false);
      }
    });
  }

  async acceptCall() {
    if (this.status !== 'ringing') return;
    this.callSessionId += 1;
    const sessionId = this.callSessionId;
    this.pendingIce = [];

    this.status = 'requesting';
    this._emitChange();
    this.unlockPlayback();
    this._preloadWorklet();

    const [stream] = await Promise.all([this._acquireMic(sessionId), this._loadIceServers()]);
    if (sessionId !== this.callSessionId) return;
    if (!stream) {
      this.declineCall();
      return;
    }

    this.status = 'connecting';
    this.mode = 'p2p';
    this.isOfferer = false;
    this.partnerMuted = false;
    this._startConnectingTimeout();
    this._emitChange();
    this.socket.emit('voice:accept', this._auth(), (res) => {
      if (sessionId !== this.callSessionId) return;
      if (res && res.ok === false) {
        if (res.code === 'AUTH_REQUIRED') {
          this.onToast(res.error || 'Sign in with Google to use live voice.');
          this.hangup(false);
          this.onAuthRequired();
          return;
        }
        this.onToast('Partner disconnected before call connected.');
        this.hangup(false);
      }
    });
  }

  declineCall() {
    this.callSessionId += 1;
    this.socket.emit('voice:decline', this._auth());
    this._cleanupMedia();
    this.status = 'idle';
    this.callerName = '';
    this._emitChange();
  }

  toggleMute() {
    if (!this.localStream) return this.muted;
    this.unlockPlayback();
    this.muted = !this.muted;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }
    if (this.relayCaptureNode) {
      try { this.relayCaptureNode.port.postMessage({ muted: this.muted }); } catch (_) {}
    }
    if (this.muted) this.localSpeaking = false;
    this.socket.emit('voice:mute', this._auth({ muted: this.muted }));
    this._emitChange();
    return this.muted;
  }

  hangup(notifyPartner = true) {
    this.callSessionId += 1;
    if (notifyPartner && this.status !== 'idle') {
      this.socket.emit('voice:leave', this._auth());
    }
    this._cleanupMedia();
    this.status = 'idle';
    this.mode = 'p2p';
    this.muted = false;
    this.partnerMuted = false;
    this.callerName = '';
    this._emitChange();
  }

  _bindSocket() {
    this.socket.on('voice:invite', (data = {}) => {
      if (this.status === 'idle') {
        this.status = 'ringing';
        this.callerName = data.fromName || 'Your partner';
        this.onChime();
        this.onToast(`📞 ${this.callerName} invited you to voice chat!`);
        this._emitChange();
        return;
      }

      // Glare resolution: both players tapped Voice around the same time
      const mySeat = this._mySeat();
      const partnerSeat = typeof data.fromSeat === 'number' ? data.fromSeat : null;
      const shouldYieldToOfferer = mySeat !== null && partnerSeat !== null ? mySeat > partnerSeat : true;

      if (this.status === 'requesting' && shouldYieldToOfferer) {
        this.callerName = data.fromName || 'Your partner';
        this.autoAcceptAfterMic = true;
      } else if (this.status === 'calling' && shouldYieldToOfferer) {
        if (this.ringTimer) {
          clearTimeout(this.ringTimer);
          this.ringTimer = null;
        }
        this.status = 'connecting';
        this.mode = 'p2p';
        this.isOfferer = false;
        this.partnerMuted = false;
        this._startConnectingTimeout();
        this._emitChange();
        this.socket.emit('voice:accept', this._auth());
      }
    });

    this.socket.on('voice:decline', () => {
      if (this.status !== 'calling' && this.status !== 'requesting') return;
      this.onToast('Partner declined voice chat for now.');
      this.hangup(false);
    });

    this.socket.on('voice:accept', async () => {
      if (this.status !== 'calling') return;
      if (this.ringTimer) {
        clearTimeout(this.ringTimer);
        this.ringTimer = null;
      }
      const sessionId = this.callSessionId;
      this.status = 'connecting';
      this.isOfferer = true;
      this._startConnectingTimeout();
      this._emitChange();

      if (!window.RTCPeerConnection) {
        this._enterRelayMode(true);
        return;
      }

      try {
        const pc = this._createPeer();
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        if (sessionId !== this.callSessionId || this.relayActive) return;
        await pc.setLocalDescription(offer);
        this.socket.emit('voice:offer', this._auth({ sdp: serializeSdp(pc.localDescription) }));
      } catch (_) {
        if (sessionId === this.callSessionId) this._enterRelayMode(true);
      }
    });

    this.socket.on('voice:offer', async (data = {}) => {
      if (!data.sdp?.sdp || !this.localStream || this.relayActive || this.relayStarting) return;
      if (this.status !== 'connecting' && this.status !== 'connected') return;
      const sessionId = this.callSessionId;
      try {
        const pc = this.pc || this._createPeer();
        await pc.setRemoteDescription(new RTCSessionDescription({ type: data.sdp.type, sdp: data.sdp.sdp }));
        if (sessionId !== this.callSessionId || this.relayActive) return;
        await this._flushPendingIce();
        const answer = await pc.createAnswer();
        if (sessionId !== this.callSessionId || this.relayActive) return;
        await pc.setLocalDescription(answer);
        this.socket.emit('voice:answer', this._auth({ sdp: serializeSdp(pc.localDescription) }));
      } catch (_) {
        if (sessionId === this.callSessionId) this._enterRelayMode(true);
      }
    });

    this.socket.on('voice:answer', async (data = {}) => {
      if (!data.sdp?.sdp || !this.pc || this.relayActive || this.relayStarting) return;
      const sessionId = this.callSessionId;
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription({ type: data.sdp.type, sdp: data.sdp.sdp }));
        if (sessionId !== this.callSessionId || this.relayActive) return;
        await this._flushPendingIce();
      } catch (_) {}
    });

    this.socket.on('voice:ice', async (data = {}) => {
      if (!data.candidate?.candidate || this.relayActive) return;
      if (this.status !== 'connecting' && this.status !== 'connected') return;
      if (this.pc && this.pc.remoteDescription) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (_) {}
      } else {
        this.pendingIce.push(data.candidate);
      }
    });

    this.socket.on('voice:relayStart', () => {
      if (!this.localStream || this.relayActive || this.relayStarting) return;
      if (this.status !== 'connecting' && this.status !== 'connected') return;
      this._enterRelayMode(false);
    });

    this.socket.on('voice:pcm', (data = {}) => {
      if (!data.pcm || !this.localStream) return;
      this._playRelayPcm(data.pcm, Number(data.sampleRate) || RELAY_SAMPLE_RATE);
    });

    this.socket.on('voice:mute', (data = {}) => {
      this.partnerMuted = Boolean(data.muted);
      if (this.partnerMuted) this.partnerSpeaking = false;
      this._emitChange();
    });

    this.socket.on('voice:leave', () => {
      if (this.status === 'idle') return;
      const wasActive = this.status === 'connected' || this.status === 'connecting';
      this.callSessionId += 1;
      this._cleanupMedia();
      this.status = 'idle';
      this.mode = 'p2p';
      this.muted = false;
      this.partnerMuted = false;
      this.callerName = '';
      this._emitChange();
      if (wasActive) this.onToast('Voice chat ended.');
    });
  }
}

export function formatVoiceTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
