import { voiceFor } from '../shared/voices';
import { relativeById } from '../shared/encounter';
import { buildInstructions } from '../shared/patientPrompt';
import { toolsFor } from '../shared/patientTools';
import type { CaseFile, PatientState, TranscriptTurn } from '../shared/types';

/**
 * Hackathon Wi-Fi / VPN drops DNS or the TCP connect now and then ("fetch failed": ENOTFOUND, ETIMEDOUT).
 * Retry those network errors twice with a short pause; HTTP errors from OpenAI are not retried.
 */
export async function withNetworkRetry(request: () => Promise<Response>, attempts = 3): Promise<Response> {
  for (let i = 1; ; i++) {
    try {
      return await request();
    } catch (error) {
      const network = error instanceof TypeError && /fetch failed/i.test(error.message);
      if (!network || i >= attempts) throw error;
      console.warn(`[openai] network error (${String((error as any).cause?.code ?? error.message)}), retry ${i}/${attempts - 1}`);
      await new Promise((resolve) => setTimeout(resolve, 800 * i));
    }
  }
}

export function createOpenAI(config: { key: string; realtimeModel: string; transcribeModel: string }) {
  return {
    async realtime(c: CaseFile, state: PatientState, sdp: string, history?: TranscriptTurn[]): Promise<string> {
      const persona = state.persona ?? 'patient';
      const relative = relativeById(c, persona);
      // The voice always fits the speaker's sex (patient.sex / relative avatar body), even if a case file is wrong.
      const voice = persona === 'patient' ? voiceFor(c.patient.sex, c.patient.voice)
        : voiceFor(relative?.avatar?.body, relative?.voice || (relative?.avatar?.body === 'F' ? 'coral' : 'echo'));
      const form = new FormData();
      form.set('sdp', sdp);
      form.set('session', JSON.stringify({
        type: 'realtime', model: config.realtimeModel, instructions: buildInstructions(c, state, history),
        output_modalities: ['audio'], max_output_tokens: 300, tools: toolsFor(persona),
        // LATENCY: the model thinks before it speaks; 'minimal' is the fastest setting (was: unset = model default).
        // Safe for disclosure because withheld facts are not in the prompt at all (see shared/patientPrompt.ts).
        // Tune with OPENAI_REALTIME_REASONING=minimal|low|medium|high in .env.
        reasoning: { effort: process.env.OPENAI_REALTIME_REASONING?.trim() || 'minimal' },
        audio: {
          input: {
            transcription: { model: config.transcribeModel },
            // LATENCY: semantic turn detection decides from the words whether the doctor has finished, so the
            // patient answers right after a complete question but does not jump into a mid-sentence pause.
            // High eagerness answers fastest. OPENAI_TURN_EAGERNESS can tune it in .env.
            turn_detection: {
              type: 'semantic_vad', eagerness: process.env.OPENAI_TURN_EAGERNESS?.trim() || 'high',
              create_response: true, interrupt_response: true,
            },
          },
          output: { voice },
        },
      }));
      const response = await withNetworkRetry(() => fetch(`https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(config.realtimeModel)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${config.key}` }, body: form, signal: AbortSignal.timeout(25_000),
      }));
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 300);
        throw new Error(`OpenAI realtime/calls returned HTTP ${response.status} ${detail}`);
      }
      return response.text();
    },

    async tts(text: string, voice: string, instructions?: string): Promise<ArrayBuffer> {
      const response = await withNetworkRetry(() => fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts',
          voice, input: text, instructions, response_format: 'mp3',
        }),
        signal: AbortSignal.timeout(20_000),
      }));
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Audio speech returned HTTP ${response.status}`);
      }
      return response.arrayBuffer();
    },
  };
}
