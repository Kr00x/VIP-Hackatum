import { relativeById } from '../shared/encounter';
import { buildInstructions } from '../shared/patientPrompt';
import { toolsFor } from '../shared/patientTools';
import type { CaseFile, PatientState, TranscriptTurn } from '../shared/types';

export function createOpenAI(config: { key: string; realtimeModel: string; transcribeModel: string }) {
  return {
    async realtime(c: CaseFile, state: PatientState, sdp: string, history?: TranscriptTurn[]): Promise<string> {
      const persona = state.persona ?? 'patient';
      const relative = relativeById(c, persona);
      const voice = persona === 'patient' ? c.patient.voice
        : relative?.voice || (relative?.avatar?.body === 'F' ? 'coral' : 'echo');
      const form = new FormData();
      form.set('sdp', sdp);
      form.set('session', JSON.stringify({
        type: 'realtime', model: config.realtimeModel, instructions: buildInstructions(c, state, history),
        output_modalities: ['audio'], tools: toolsFor(persona),
        audio: {
          input: { transcription: { model: config.transcribeModel }, turn_detection: { type: 'server_vad' } },
          output: { voice },
        },
      }));
      const response = await fetch(`https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(config.realtimeModel)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${config.key}` }, body: form, signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`OpenAI realtime/calls returned HTTP ${response.status}`);
      }
      return response.text();
    },

    async tts(text: string, voice: string, instructions?: string): Promise<ArrayBuffer> {
      const response = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts',
          voice, input: text, instructions, response_format: 'mp3',
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Audio speech returned HTTP ${response.status}`);
      }
      return response.arrayBuffer();
    },
  };
}
