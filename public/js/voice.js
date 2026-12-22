/* Zero-cost peer-to-peer WebRTC live voice chat for Iddaram couples */

const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export class VoiceChat {
  constructor({ socket, audioEl, onChange, onToast, onChime }) {
    this.socket = socket;
    this.audioEl = audioEl;
    this.onChange = onChange || (() => {});
    this.onToast = onToast || (() => {});
    this.onChime = onChime || (() => {});

    this.status = 'idle'; // 'idle' | 'calling' | 'ringing' | 'connecting' | 'connected'
    this.muted = false;
    this.partnerMuted = false;
    this.localSpeaking = false;
    this.partnerSpeaking = false;
    this.callerName = '';
    this.elapsedSec = 0;

    this.pc = null;
    this.localStream = null;
    this.remoteStream = null;
    this.pendingIce = [];
    this.iceServers = DEFAULT_ICE;
    this.meterCtx = null;
    this.meterRaf = null;
    this.localAnalyser = null;
    this.remoteAnalyser = null;
    this.timerInterval = null;
    this._bindSocket();
  }

  _emitChange() {
    this.onChange({
      status: this.status,
      muted: this.muted,
      partnerMuted: this.partnerMuted,
      localSpeaking: this.localSpeaking,
      partnerSpeaking: this.partnerSpeaking,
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
        }
      }
    } catch (_) {}
  }

  _isSupported() {
    return Boolean(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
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

  _createPeer() {
    this._closePeerOnly();
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;
    this.pendingIce = [];

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.socket.emit('voice:ice', { candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate });
      }
    };

    pc.ontrack = (e) => {
      const [stream] = e.streams;
      if (stream) {
        this.remoteStream = stream;
        if (this.audioEl) {
          this.audioEl.srcObject = stream;
          this.audioEl.play().catch(() => {});
        }
        this._startMeter();
      }
    };

    pc.onconnectionstatechange = () => {
      if (!this.pc) return;
      if (pc.connectionState === 'connected') {
        this.status = 'connected';
        this._startTimer();
        this._startMeter();
        this.onToast('🎙️ Voice chat connected!');
        this._emitChange();
      } else if (pc.connectionState === 'failed') {
        this.onToast('Voice connection lost — please try again.');
        this.hangup(true);
      } else if (pc.connectionState === 'closed') {
        this._stopTimer();
      }
    };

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
    this._stopTimer();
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
        if (this.status !== 'connected' && this.status !== 'connecting') return;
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
    this.localSpeaking = false;
    this.partnerSpeaking = false;
    if (this.meterCtx) {
      try { this.meterCtx.close(); } catch (_) {}
      this.meterCtx = null;
    }
  }

  _closePeerOnly() {
    if (this.pc) {
      try {
        this.pc.onicecandidate = null;
        this.pc.ontrack = null;
        this.pc.onconnectionstatechange = null;
        this.pc.close();
      } catch (_) {}
      this.pc = null;
    }
    this.pendingIce = [];
  }

  _cleanupMedia() {
    this._stopMeter();
    this._stopTimer();
    this._closePeerOnly();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try { track.stop(); } catch (_) {}
      }
      this.localStream = null;
    }
    this.remoteStream = null;
    if (this.audioEl) this.audioEl.srcObject = null;
  }

  async startCall() {
    if (this.status !== 'idle') return;
    await this._loadIceServers();
    const stream = await this._acquireMic();
    if (!stream) return;

    this.status = 'calling';
    this.partnerMuted = false;
    this._emitChange();
    this.socket.emit('voice:invite', {}, (res) => {
      if (res && res.ok === false) {
        this.onToast('Partner is not in the room yet.');
        this.hangup(false);
      }
    });
  }

  async acceptCall() {
    if (this.status !== 'ringing') return;
    await this._loadIceServers();
    const stream = await this._acquireMic();
    if (!stream) {
      this.declineCall();
      return;
    }
    this.status = 'connecting';
    this.partnerMuted = false;
    this._emitChange();
    this.socket.emit('voice:accept', {});
  }

  declineCall() {
    this.socket.emit('voice:decline', {});
    this._cleanupMedia();
    this.status = 'idle';
    this.callerName = '';
    this._emitChange();
  }

  toggleMute() {
    if (!this.localStream) return this.muted;
    this.muted = !this.muted;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }
    this.socket.emit('voice:mute', { muted: this.muted });
    this._emitChange();
    return this.muted;
  }

  hangup(notifyPartner = true) {
    if (notifyPartner && this.status !== 'idle') {
      this.socket.emit('voice:leave', {});
    }
    this._cleanupMedia();
    this.status = 'idle';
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
      this._emitChange();
      try {
        const pc = this._createPeer();
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        this.socket.emit('voice:offer', { sdp: pc.localDescription });
      } catch (err) {
        this.onToast('Could not start voice connection.');
        this.hangup(true);
      }
    });

    this.socket.on('voice:offer', async (data = {}) => {
      if (!data.sdp || !this.localStream) return;
      try {
        const pc = this._createPeer();
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        await this._flushPendingIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.socket.emit('voice:answer', { sdp: pc.localDescription });
      } catch (err) {
        this.onToast('Voice handshake failed — try again.');
        this.hangup(true);
      }
    });

    this.socket.on('voice:answer', async (data = {}) => {
      if (!data.sdp || !this.pc) return;
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        await this._flushPendingIce();
      } catch (_) {}
    });

    this.socket.on('voice:ice', async (data = {}) => {
      if (!data.candidate) return;
      if (this.pc && this.pc.remoteDescription) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (_) {}
      } else {
        this.pendingIce.push(data.candidate);
      }
    });

    this.socket.on('voice:mute', (data = {}) => {
      this.partnerMuted = Boolean(data.muted);
      this._emitChange();
    });

    this.socket.on('voice:leave', () => {
      if (this.status === 'idle') return;
      const wasActive = this.status === 'connected' || this.status === 'connecting';
      this._cleanupMedia();
      this.status = 'idle';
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
