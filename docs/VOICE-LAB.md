# Voice lab

The lab sends five scripted doctor turns to the Realtime patient and hallway relatives. It measures the time from `response.create` to the first audio chunk and to `response.done`, captures transcripts and tool calls, and reports the median and p90 first-audio latency per persona. The in-room relative TTS run measures the full WAV download for each of six emotions. Realtime uses text input over WebSocket, so timings cover model replies and network transit.

Run from the repository root with Node 24 and `OPENAI_API_KEY` set in `.env` or the shell.

```sh
npx tsx scripts/voice-lab.ts --case stroke-truck-driver --only patient
npx tsx scripts/voice-lab.ts --case stroke-truck-driver --only relatives
npx tsx scripts/voice-lab.ts --case stroke-truck-driver --only tts
```

Omit `--case` to run all cases and omit `--only` to run all three modes. Use `--model` to override `OPENAI_REALTIME_MODEL` (default `gpt-realtime-2.1`).

WAVs land in `data/voice-lab/<case>/`, with the latest run’s tables, transcripts, and tool calls in `data/voice-lab/summary.md`. Listen for a voice that fits the character’s gender and age, natural pacing, irritation in turn 2, and shock or audible crying in turns 4 and 5. Listen for any stage directions spoken aloud. Compare the six TTS clips for clear differences in delivery.
