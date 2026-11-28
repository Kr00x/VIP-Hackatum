// Voice mode: OpenAI Realtime over WebRTC (speech in, speech out).
// The server adds the API key and session config (unified interface), so the key
// never reaches the browser. Tool calls are executed locally by the PatientEngine.

export class RealtimeChannel {
  constructor({ engine, stage, caseId, personaId, mode, hooks }) {
    this.kind = 'voice';
    this.engine = engine;
    this.stage = stage;
    this.caseId = caseId;
    this.personaId = personaId;
    this.mode = mode;
    this.h = hooks;
    this.dc = null;
    this.pc = null;
    this.patientSpeaking = false;
    this._interruptedNext = false;
    this._pendingCalls = new Map();
    this._partial = '';
    this._speechStoppedAt = 0;
    this.latencies = [];      // felt latency: you stop making sound -> patient's first audio
    this.modelLatencies = []; // turn detected -> patient's first audio (the AI part only)
    this._lastVoiceAt = 0;
    this.connected = false;
  }

  // Watch the mic level locally so we can measure the latency the doctor actually feels,
  // including the time the turn detection waits before deciding they have finished.
  _startVoiceMeter(stream) {
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Float32Array(an.fftSize);
      let floor = 0.01;
      this._meterCtx = ctx;
      this._meter = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        if (rms < floor * 1.5) floor = floor * 0.98 + rms * 0.02; // track background noise
        if (!this.patientSpeaking && rms > Math.max(0.012, floor * 3)) this._lastVoiceAt = performance.now();
      }, 20);
    } catch { /* metering is optional */ }
  }

  async start() {
    this.h.onStatus?.('Requesting microphone…');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    this.micStream = stream;
    const [micTrack] = stream.getAudioTracks();
    this.micTrack = micTrack;
    this._startVoiceMeter(stream);
    this.stage.startListening?.(stream);

    await this.stage.enableHeadAudio();
    this.stage.onSpeechStart = () => this._setSpeaking(true);
    this.stage.onSpeechEnd = () => this._setSpeaking(false);

    const pc = new RTCPeerConnection();
    this.pc = pc;
    pc.ontrack = (e) => {
      if (e.track.kind !== 'audio') return;
      this.stage.attachRemoteStream(e.streams[0]);
    };
    pc.addTrack(micTrack, stream);
    const dc = pc.createDataChannel('oai-events');
    this.dc = dc;
    dc.addEventListener('message', (ev) => this._onMessage(ev));
    dc.addEventListener('open', () => { this.connected = true; this.h.onStatus?.('Connected – speak to the patient', 'ok'); });
    dc.addEventListener('close', () => { this.connected = false; if (!this.stopped) this.h.onStatus?.('Disconnected', 'warn'); });

    await pc.setLocalDescription(await pc.createOffer());
    this.h.onStatus?.('Connecting to the patient…');
    const r = await fetch('/api/realtime/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sdp: pc.localDescription.sdp, caseId: this.caseId, personaId: this.personaId, mode: this.mode })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `Session failed (${r.status})`);
    this.model = data.model;
    await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`WebRTC timeout (${pc.connectionState})`)), 15000);
      const check = () => {
        if (pc.connectionState === 'connected') { clearTimeout(to); resolve(); }
        if (pc.connectionState === 'failed') { clearTimeout(to); reject(new Error('WebRTC connection failed')); }
      };
      pc.addEventListener('connectionstatechange', check);
      check();
    });
  }

  _send(obj) {
    if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(obj));
  }

  _setSpeaking(on) {
    if (this.patientSpeaking === on) return;
    this.patientSpeaking = on;
    this.engine.setPatientSpeaking(on);
    this.h.onPatientSpeaking?.(on);
  }

  _onMessage(ev) {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    const type = m.type;
    if (window.VIP_DEBUG && !type.endsWith('.delta')) console.debug('[rt]', type, m);
    switch (type) {
      case 'session.created':
      case 'session.updated':
        break;
      case 'input_audio_buffer.speech_started':
        if (this.patientSpeaking) this._interruptedNext = true;
        this.h.onStudentSpeaking?.(true);
        this.stage.lookAtStudent(1500);
        break;
      case 'input_audio_buffer.speech_stopped':
        this._speechStoppedAt = performance.now();
        this._wantResponse = false; // the server answers this turn itself
        this.h.onStudentSpeaking?.(false);
        break;
      case 'conversation.item.input_audio_transcription.delta':
        this.h.onStudentText?.(m.delta || '', false);
        break;
      case 'conversation.item.input_audio_transcription.completed': {
        const text = (m.transcript || '').trim();
        if (text) {
          const r = this.engine.studentSaid(text, { interrupted: this._interruptedNext });
          this.h.onStudentText?.(text, true, r);
        }
        this._interruptedNext = false;
        break;
      }
      case 'output_audio_buffer.started':
        if (this._speechStoppedAt) {
          const now = performance.now();
          const model = Math.round(now - this._speechStoppedAt);
          // fall back to the model figure if the meter missed the end of speech
          const felt = this._lastVoiceAt && this._lastVoiceAt <= this._speechStoppedAt ? Math.round(now - this._lastVoiceAt) : model;
          this.modelLatencies.push(model);
          this.latencies.push(felt);
          this.h.onLatency?.(felt, model);
          this._speechStoppedAt = 0;
        }
        this._setSpeaking(true);
        break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        this._setSpeaking(false);
        break;
      case 'response.output_audio_transcript.delta':
      case 'response.output_text.delta':
        this._partial += m.delta || '';
        this.h.onPatientText?.(this._partial, false);
        break;
      case 'response.output_audio_transcript.done':
      case 'response.output_text.done': {
        const text = (m.transcript ?? m.text ?? this._partial).trim();
        this._partial = '';
        if (text) {
          this.engine.patientSaid(text);
          this.h.onPatientText?.(text, true);
        }
        break;
      }
      case 'response.function_call_arguments.done':
        this._handleCall(m);
        break;
      case 'response.created':
        this.responseActive = true;
        break;
      case 'response.done':
        this.responseActive = false;
        this._onResponseDone(m.response);
        if (this._wantResponse) { this._wantResponse = false; this._createResponse(); }
        break;
      case 'error':
        if (/active response in progress/i.test(m.error?.message || '')) break;
        if (/no active response|Cancellation failed/i.test(m.error?.message || '')) break;
        console.error('[rt] error', m.error);
        this.h.onStatus?.(`Realtime error: ${m.error?.message || 'unknown'}`, 'error');
        break;
      default:
        break;
    }
  }

  _handleCall(m) {
    let args = {};
    try { args = m.arguments ? JSON.parse(m.arguments) : {}; } catch { }
    const { output, effects } = this.engine.handleToolCall(m.name, args);
    this.h.onEffects?.(effects, { name: m.name, args, output });
    this._send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: m.call_id, output: JSON.stringify(output) } });
    this._pendingCalls.set(m.call_id, m.name);
  }

  // Ask for a patient answer. If one is still being generated, queue it and send it
  // as soon as the current response is done (the API allows one at a time).
  _createResponse() {
    if (this.responseActive) { this._wantResponse = true; return; }
    this.responseActive = true; // set optimistically until response.created/done arrive
    this._send({ type: 'response.create' });
  }

  _onResponseDone(resp) {
    const out = resp?.output || [];
    const calls = out.filter(o => o.type === 'function_call');
    if (!calls.length) return;
    const spoke = out.some(o => o.type === 'message');
    const needsAnswer = calls.some(c => c.name === 'recall' || c.name === 'perform_exam');
    for (const c of calls) this._pendingCalls.delete(c.call_id);
    if (needsAnswer || !spoke) this._createResponse();
  }

  // Typed input (fallback when the mic is a problem, or the room is too loud)
  sendText(text) {
    const r = this.engine.studentSaid(text);
    this.h.onStudentText?.(text, true, r);
    if (this.responseActive || this.patientSpeaking) {
      this._send({ type: 'response.cancel' });
      this._send({ type: 'output_audio_buffer.clear' });
    }
    this._send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
    this._speechStoppedAt = performance.now();
    this._createResponse();
  }

  // Situation notes from the engine (position changes, trust shifts, door silence)
  pushNotes(notes) {
    for (const n of notes) {
      this._send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: n.text }] } });
      if (n.respond && !this.patientSpeaking) this._createResponse();
    }
  }

  setMicEnabled(on) { if (this.micTrack) this.micTrack.enabled = on; }

  stop() {
    this.stopped = true;
    try { this.dc?.close(); } catch { }
    try { this.pc?.getSenders().forEach(s => { try { this.pc.removeTrack(s); } catch { } }); this.pc?.close(); } catch { }
    try { this.micStream?.getTracks().forEach(t => t.stop()); } catch { }
    clearInterval(this._meter);
    this.stage.stopListening?.();
    try { this._meterCtx?.close(); } catch { }
    this.stage.detachRemoteStream();
    this._setSpeaking(false);
  }
}
