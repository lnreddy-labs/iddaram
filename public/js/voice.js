/* Live voice chat for Iddaram couples:
 *  1. Attempts direct peer-to-peer WebRTC first (lowest latency).
 *  2. If direct NAT traversal fails (common on 4G/5G/AP-isolated Wi-Fi without TURN),
 *     automatically switches BOTH sides to encrypted Socket.IO audio relay
 *     (16 kHz PCM16 mono) which works identically across iOS Safari, Android Chrome,
 *     Desktop Chrome, Firefox, and Edge.
 */

const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const RELAY_SAMPLE_RATE = 16000;
const RELAY_CHUNK_SAMPLES = 2048; // ~128 ms per chunk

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
  // Copy into a fresh aligned ArrayBuffer so Int16Array never throws on odd byteOffset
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
    const start = Math.floor(i * ratio);
    const end = Math.min(float32.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += float32[j];
      count += 1;
    }
    const sample = count > 0 ? sum / count : float32[Math.min(start, float32.length - 1)];
    const s = Math.max(-1, Math.min(1, sample));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export class VoiceChat {
  constructor({ socket, audioEl, getRoomAuth, onChange, onToast, onChime }) {
    this.socket = socket;
    this.audioEl = audioEl;
    this.getRoomAuth = getRoomAuth || (() => ({}));
    this.onChange = onChange || (() => {});
    this.onToast = onToast || (() => {});
    this.onChime = onChime || (() => {});

    this.status = 'idle'; // 'idle' | 'calling' | 'ringing' | 'connecting' | 'connected'
    this.mode = 'p2p'; // 'p2p' | 'relay'
    this.muted = false;
    this.partnerMuted = false;
    this.localSpeaking = false;
    this.partnerSpeaking = false;
    this.audioBlocked = false;
    this.callerName = '';
    this.elapsedSec = 0;

    this.pc = null;
    this.localStream = null;
    this.remoteStream = null;
    this.pendingIce = [];
    this.iceServers = DEFAULT_ICE;
    this.hasTurn = false;
    this.isOfferer = false;
    this.connectingTimer = null;

    this.meterCtx = null;
    this.meterRaf = null;
    this.localAnalyser = null;
    this.remoteAnalyser = null;
    this.timerInterval = null;

    this.relayCtx = null;
    this.relaySource = null;
    this.relayProcessor = null;
    this.relaySilentGain = null;
    this.relayNextPlayTime = 0;
    this.relaySampleBuf = [];
    this.relayActive = false;
    this.speakDecayTimer = null;
    this.localSpeakDecayTimer = null;

    this._bindSocket();
  }

  _auth(extra = {}) {
    const auth = this.getRoomAuth() || {};
    return { code: auth.code, token: auth.token, ...extra };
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

  async _loadIceServers() {
    try {
      const res = await fetch('/api/ice');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          this.iceServers = data.iceServers;
          this.hasTurn = this.iceServers.some((s) => {
            const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
            return urls.some((u) => typeof u === 'string' && /^turns?:/i.test(u));
          });
        }
      }
    } catch (_) {}
  }

  _isSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  unlockPlayback() {
    // Called inside user tap gestures so iOS Safari / mobile Chrome always allows audio output
    if (this.audioEl) {
      try {
        this.audioEl.muted = false;
        this.audioEl.volume = 1;
        this.audioEl.playsInline = true;
        this.audioEl.autoplay = true;
        if (this.remoteStream) {
          this.audioEl.play().catch(() => {});
        }
      } catch (_) {}
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      try {
        if (!this.relayCtx || this.relayCtx.state === 'closed') {
          this.relayCtx = new AC();
        }
        if (this.relayCtx.state === 'suspended') {
          this.relayCtx.resume().then(() => {
            if (this.audioBlocked) {
              this.audioBlocked = false;
              this._emitChange();
            }
          }).catch(() => {});
        } else if (this.audioBlocked) {
          this.audioBlocked = false;
          this._emitChange();
        }
      } catch (_) {}
    }
  }

  async _acquireMic() {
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
        },
        video: false,
      });
      this.localStream = stream;
      this.muted = false;
      return stream;
    } catch (err) {
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      this.onToast(denied ? 'Microphone access denied — enable it in browser settings.' : 'Could not access microphone.');
      return null;
    }
  }

  _clearConnectingTimeout() {
    if (this.connectingTimer) {
      clearTimeout(this.connectingTimer);
      this.connectingTimer = null;
    }
  }

  _startConnectingTimeout() {
    this._clearConnectingTimeout();
    // If direct WebRTC hasn't connected within 5s, seamlessly switch BOTH sides to universal relay
    this.connectingTimer = setTimeout(() => {
      if (this.status === 'connecting' && !this.relayActive) {
        this._enterRelayMode(true);
      }
    }, 5000);
  }

  _markConnected(mode = 'p2p') {
    if (this.status === 'connected' && this.mode === mode) return;
    this._clearConnectingTimeout();
    this.mode = mode;
    this.status = 'connected';
    this._startTimer();
    if (mode === 'p2p') {
      this._startMeter();
    }
    this.onToast('🎙️ Voice chat connected!');
    this._emitChange();
  }

  /* -------- Universal Cross-Network 16 kHz PCM16 Audio Relay -------- */

  _enterRelayMode(notifyPartner = false) {
    if (this.relayActive || !this.localStream) return;
    this.relayActive = true;
    this._closePeerOnly();
    this._stopMeter();
    if (this.audioEl) {
      try { this.audioEl.srcObject = null; } catch (_) {}
    }

    if (notifyPartner) {
      this.socket.emit('voice:relayStart', this._auth({ sampleRate: RELAY_SAMPLE_RATE }));
    }

    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      this.onToast('Your browser does not support voice audio.');
      this.hangup(true);
      return;
    }

    try {
      if (!this.relayCtx || this.relayCtx.state === 'closed') {
        this.relayCtx = new AC();
      }
      const ctx = this.relayCtx;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {
          this.audioBlocked = true;
          this._emitChange();
        });
      }

      this.relayNextPlayTime = 0;
      this.relaySampleBuf = [];

      const src = ctx.createMediaStreamSource(this.localStream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      // Use tiny non-zero gain so mobile Safari/Chrome never optimizes away onaudioprocess!
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0.00001;

      processor.onaudioprocess = (e) => {
        if (!this.relayActive || this.muted) return;
        const input = e.inputBuffer.getChannelData(0);

        let sumSq = 0;
        for (let i = 0; i < input.length; i += 4) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / (input.length / 4));
        if (rms > 0.025) {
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
          }, 300);
        }

        const pcmChunk = downsampleToInt16(input, ctx.sampleRate, RELAY_SAMPLE_RATE);
        for (let i = 0; i < pcmChunk.length; i += 1) {
          this.relaySampleBuf.push(pcmChunk[i]);
        }
        while (this.relaySampleBuf.length >= RELAY_CHUNK_SAMPLES) {
          const slice = this.relaySampleBuf.splice(0, RELAY_CHUNK_SAMPLES);
          const packet = new Int16Array(slice);
          this.socket.emit('voice:pcm', this._auth({ pcm: packet.buffer, sampleRate: RELAY_SAMPLE_RATE }));
        }
      };

      src.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      // Pin references on window briefly to prevent aggressive mobile WebKit GC of ScriptProcessor
      window.__iddaramVoiceNode = processor;
      this.relaySource = src;
      this.relayProcessor = processor;
      this.relaySilentGain = silentGain;

      this._markConnected('relay');
    } catch (err) {
      console.warn('[voice] relay start failed:', err);
      this.onToast('Could not start voice audio — check microphone permissions.');
      this.hangup(true);
    }
  }

  _playRelayPcm(rawBuffer, sampleRate = RELAY_SAMPLE_RATE) {
    // Always follow partner into relay even if this side momentarily thought P2P connected!
    if (!this.relayActive && this.localStream) {
      this._enterRelayMode(true);
    }
    if (!this.relayCtx || this.partnerMuted) return;
    try {
      const ctx = this.relayCtx;
      if (ctx.state === 'suspended') {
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

      const float32 = new Float32Array(int16.length);
      let sumSq = 0;
      for (let i = 0; i < int16.length; i += 1) {
        const s = int16[i] / 0x8000;
        float32[i] = s;
        if (i % 4 === 0) sumSq += s * s;
      }

      const rms = Math.sqrt(sumSq / Math.max(1, int16.length / 4));
      if (rms > 0.02) {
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
        }, 340);
      }

      const safeRate = Math.max(8000, Math.min(48000, Number(sampleRate) || RELAY_SAMPLE_RATE));
      const audioBuf = ctx.createBuffer(1, float32.length, safeRate);
      audioBuf.getChannelData(0).set(float32);

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);

      const now = ctx.currentTime;
      if (this.relayNextPlayTime < now || this.relayNextPlayTime > now + 0.7) {
        this.relayNextPlayTime = now + 0.05;
      }
      src.start(this.relayNextPlayTime);
      this.relayNextPlayTime += audioBuf.duration;
    } catch (_) {}
  }

  _stopRelay() {
    this.relayActive = false;
    this.relaySampleBuf = [];
    this.relayNextPlayTime = 0;
    this.audioBlocked = false;
    clearTimeout(this.speakDecayTimer);
    clearTimeout(this.localSpeakDecayTimer);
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
    this.pendingIce = [];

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
      const stream = (e.streams && e.streams[0]) ? e.streams[0] : new MediaStream([e.track]);
      this.remoteStream = stream;
      if (this.audioEl) {
        this.audioEl.srcObject = stream;
        this.audioEl.muted = false;
        this.audioEl.play().catch(() => {
          this.audioBlocked = true;
          this._emitChange();
        });
      }
      this._startMeter();
    };

    const handleState = (st) => {
      if (!this.pc || this.relayActive) return;
      if (st === 'connected' || st === 'completed') {
        this._markConnected('p2p');
      } else if (st === 'failed') {
        this._enterRelayMode(true);
      }
    };

    pc.oniceconnectionstatechange = () => handleState(pc.iceConnectionState);
    pc.onconnectionstatechange = () => handleState(pc.connectionState);
    return pc;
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

  _startMeter() {
    this._stopMeter();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      this.meterCtx = ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const makeAnalyser = (stream) => {
        if (!stream || stream.getAudioTracks().length === 0) return null;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        return analyser;
      };

      this.localAnalyser = makeAnalyser(this.localStream);
      this.remoteAnalyser = makeAnalyser(this.remoteStream);
      const buf = new Uint8Array(128);

      let lastEmit = 0;
      const sample = (analyser) => {
        if (!analyser) return 0;
        analyser.getByteFrequencyData(buf);
        let sum = 0;
        for (let i = 0; i < 32; i += 1) sum += buf[i];
        return sum / 32;
      };

      const loop = (now) => {
        if (this.relayActive || (this.status !== 'connected' && this.status !== 'connecting')) return;
        const lSpeak = !this.muted && sample(this.localAnalyser) > 18;
        const rSpeak = !this.partnerMuted && sample(this.remoteAnalyser) > 18;
        if ((lSpeak !== this.localSpeaking || rSpeak !== this.partnerSpeaking) && now - lastEmit > 120) {
          lastEmit = now;
          this.localSpeaking = lSpeak;
          this.partnerSpeaking = rSpeak;
          this._emitChange();
        }
        this.meterRaf = requestAnimationFrame(loop);
      };
      this.meterRaf = requestAnimationFrame(loop);
    } catch (_) {}
  }

  _stopMeter() {
    if (this.meterRaf) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    this.localAnalyser = null;
    this.remoteAnalyser = null;
    if (this.meterCtx) {
      try { this.meterCtx.close(); } catch (_) {}
      this.meterCtx = null;
    }
  }

  _closePeerOnly() {
    this._clearConnectingTimeout();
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
    this.pendingIce = [];
  }

  _cleanupMedia() {
    this._stopRelay();
    this._stopMeter();
    this._stopTimer();
    this._closePeerOnly();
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
    if (this.audioEl) this.audioEl.srcObject = null;
  }

  async startCall() {
    if (this.status !== 'idle') return;
    this.unlockPlayback();
    const [stream] = await Promise.all([this._acquireMic(), this._loadIceServers()]);
    if (!stream) return;

    this.status = 'calling';
    this.mode = 'p2p';
    this.isOfferer = true;
    this.partnerMuted = false;
    this._emitChange();
    this.socket.emit('voice:invite', this._auth(), (res) => {
      if (res && res.ok === false) {
        this.onToast('Partner is not in the room yet.');
        this.hangup(false);
      }
    });
  }

  async acceptCall() {
    if (this.status !== 'ringing') return;
    this.unlockPlayback();
    const [stream] = await Promise.all([this._acquireMic(), this._loadIceServers()]);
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
    this.socket.emit('voice:accept', this._auth());
  }

  declineCall() {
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
    if (this.muted) this.localSpeaking = false;
    this.socket.emit('voice:mute', this._auth({ muted: this.muted }));
    this._emitChange();
    return this.muted;
  }

  hangup(notifyPartner = true) {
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
      if (this.status !== 'idle') return;
      this.status = 'ringing';
      this.callerName = data.fromName || 'Your partner';
      this.onChime();
      this.onToast(`📞 ${this.callerName} invited you to voice chat!`);
      this._emitChange();
    });

    this.socket.on('voice:decline', () => {
      if (this.status !== 'calling') return;
      this.onToast('Partner declined voice chat for now.');
      this.hangup(false);
    });

    this.socket.on('voice:accept', async () => {
      if (this.status !== 'calling') return;
      this.status = 'connecting';
      this.isOfferer = true;
      this._startConnectingTimeout();
      this._emitChange();

      // If no TURN server is configured, skip directly to universal relay OR try P2P briefly
      if (!window.RTCPeerConnection) {
        this._enterRelayMode(true);
        return;
      }

      try {
        const pc = this._createPeer();
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        this.socket.emit('voice:offer', this._auth({ sdp: serializeSdp(pc.localDescription) }));
      } catch (_) {
        this._enterRelayMode(true);
      }
    });

    this.socket.on('voice:offer', async (data = {}) => {
      if (!data.sdp?.sdp || !this.localStream || this.relayActive) return;
      try {
        const pc = this.pc || this._createPeer();
        await pc.setRemoteDescription(new RTCSessionDescription({ type: data.sdp.type, sdp: data.sdp.sdp }));
        await this._flushPendingIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.socket.emit('voice:answer', this._auth({ sdp: serializeSdp(pc.localDescription) }));
      } catch (_) {
        this._enterRelayMode(true);
      }
    });

    this.socket.on('voice:answer', async (data = {}) => {
      if (!data.sdp?.sdp || !this.pc || this.relayActive) return;
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription({ type: data.sdp.type, sdp: data.sdp.sdp }));
        await this._flushPendingIce();
      } catch (_) {}
    });

    this.socket.on('voice:ice', async (data = {}) => {
      if (!data.candidate?.candidate || this.relayActive) return;
      if (this.pc && this.pc.remoteDescription) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (_) {}
      } else {
        this.pendingIce.push(data.candidate);
      }
    });

    this.socket.on('voice:relayStart', () => {
      // Force-switch to relay even if this side momentarily thought P2P connected!
      if (!this.localStream || this.relayActive) return;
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
