import { buildInstructions } from '../shared/patientPrompt';
import { PATIENT_TOOLS } from '../shared/patientTools';
import type { CaseFile, PatientState } from '../shared/types';

export function createOpenAI(config: { key: string; realtimeModel: string; transcribeModel: string }) {
  return {
    async realtime(c: CaseFile, state: PatientState, sdp: string): Promise<string> {
      const form = new FormData();
      form.set('sdp', sdp);
      form.set('session', JSON.stringify({
        type: 'realtime', model: config.realtimeModel, instructions: buildInstructions(c, state),
        output_modalities: ['audio'], tools: PATIENT_TOOLS,
        audio: {
          input: { transcription: { model: config.transcribeModel }, turn_detection: { type: 'server_vad' } },
          output: { voice: c.patient.voice },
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
  };
}
