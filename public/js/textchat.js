// Text mode (LLM via the server proxy) and offline mode (mock patient).
// Both speak through the avatar with browser speech synthesis + lip-sync, and both
// use the same PatientEngine for gating, so the trust mechanic works identically.
import { MockPatient } from '/shared/mock.js';

class BaseTextChannel {
  constructor({ engine, stage, hooks }) {
    this.engine = engine;
    this.stage = stage;
    this.h = hooks;
    this.busy = false;
    this.queue = [];
    this.patientSpeaking = false;
    this.latencies = [];
    this.speechInput = null;
  }

  async _speak(text) {
    this.engine.patientSaid(text);
    this.h.onPatientText?.(text, true);
    await this.stage.speakText(text, {
      sex: this.engine.persona.sex,
      rate: this.engine.persona.sex === 'F' ? 1.08 : 0.95,
      onStart: () => this._setSpeaking(true),
      onEnd: () => this._setSpeaking(false)
    });
  }

  _setSpeaking(on) {
    this.patientSpeaking = on;
    this.engine.setPatientSpeaking(on);
    this.h.onPatientSpeaking?.(on);
    if (this.speechInput) this.speechInput.paused = on; // don't transcribe our own voice
  }

  sendText(text) {
    const interrupted = this.patientSpeaking;
    if (interrupted) this.stage.stopSpeaking();
    const r = this.engine.studentSaid(text, { interrupted });
    this.h.onStudentText?.(text, true, r);
    this.queue.push({ kind: 'user', text });
    this._drain();
  }

  pushNotes(notes) {
    for (const n of notes) {
      this.queue.push({ kind: 'note', text: n.text, respond: n.respond });
    }
    if (notes.some(n => n.respond)) this._drain();
  }

  async _drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const items = this.queue.splice(0);
        const hasUser = items.some(i => i.kind === 'user' || i.respond);
        const t0 = performance.now();
        const reply = await this._generate(items, hasUser);
        if (reply) {
          this.latencies.push(Math.round(performance.now() - t0));
          this.h.onLatency?.(this.latencies[this.latencies.length - 1]);
          await this._speak(reply);
        }
      }
    } catch (e) {
      console.error(e);
      this.h.onStatus?.(String(e.message || e), 'error');
    } finally {
      this.busy = false;
    }
  }

  // Optional microphone input via the browser's speech recognition (Chrome/Edge)
  enableSpeechInput(on) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { this.h.onStatus?.('Speech recognition not available in this browser – type instead.', 'warn'); return false; }
    if (!on) { this.speechInput?.stop(); this.speechInput = null; return true; }
    const rec = new SR();
    rec.lang = 'en-GB';
    rec.continuous = true;
    rec.interimResults = true;
    rec.paused = false;
    rec.onresult = (ev) => {
      if (rec.paused) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) this.sendText(r[0].transcript.trim());
        else this.h.onStudentText?.(r[0].transcript, false);
      }
    };
    rec.onend = () => { if (this.speechInput === rec) { try { rec.start(); } catch { } } };
    rec.onerror = (e) => { if (e.error !== 'no-speech') this.h.onStatus?.(`Mic: ${e.error}`, 'warn'); };
    rec.start();
    this.speechInput = rec;
    return true;
  }

  stop() {
    this.enableSpeechInput(false);
    this.stage.stopSpeaking();
    this.queue = [];
  }
}

export class MockChannel extends BaseTextChannel {
  constructor(opts) {
    super(opts);
    this.kind = 'offline';
    this.mock = new MockPatient(this.engine);
  }
  async start() { this.h.onStatus?.('Offline patient ready (no AI) – type or use the mic', 'ok'); }
  async _generate(items, hasUser) {
    const users = items.filter(i => i.kind === 'user');
    const respondNote = items.find(i => i.respond);
    if (!users.length && respondNote) {
      return this.engine.persona.sex === 'F' ? 'Um... hello? Are you here for me?' : 'Are you coming in, or are we shouting across the room?';
    }
    if (!hasUser) return null;
    const text = users.map(u => u.text).join(' ');
    await new Promise(r => setTimeout(r, 500 + Math.random() * 400));
    const res = this.mock.respond(text);
    for (const c of res.toolCalls) this.h.onEffects?.(c.result.effects, { name: c.name, args: c.args, output: c.result.output });
    return res.text;
  }
}

export class LLMTextChannel extends BaseTextChannel {
  constructor(opts) {
    super(opts);
    this.kind = 'text';
    this.history = [];
  }
  async start() { this.h.onStatus?.('AI patient ready (text) – type or use the mic', 'ok'); }

  async _chat(messages) {
    const r = await fetch('/api/llm/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, tools: this.engine.chatTools() })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `LLM error ${r.status}`);
    return data.choices?.[0]?.message;
  }

  async _generate(items, hasUser) {
    for (const i of items) {
      if (i.kind === 'user') this.history.push({ role: 'user', content: i.text });
      else this.history.push({ role: 'system', content: i.text });
    }
    if (!hasUser) return null;
    const system = { role: 'system', content: this.engine.systemPrompt({ channel: 'text' }) };
    for (let step = 0; step < 4; step++) {
      const msg = await this._chat([system, ...this.history]);
      if (!msg) return null;
      if (msg.tool_calls?.length) {
        this.history.push({ role: 'assistant', content: msg.content || null, tool_calls: msg.tool_calls });
        for (const tc of msg.tool_calls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch { }
          const { output, effects } = this.engine.handleToolCall(tc.function.name, args);
          this.h.onEffects?.(effects, { name: tc.function.name, args, output });
          this.history.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(output) });
        }
        continue;
      }
      const text = (msg.content || '').trim();
      this.history.push({ role: 'assistant', content: text });
      return text;
    }
    return null;
  }
}
