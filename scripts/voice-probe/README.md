# Voice probe

From the repository root, use Python 3.9 or later with Playwright and its Chromium browser installed.
Start the app with Realtime enabled and set `OPENAI_API_KEY` in the shell that generates the questions.

```sh
python scripts/voice-probe/make_questions.py
python scripts/voice-probe/voice_probe.py --url http://127.0.0.1:5174/ --case stroke-truck-driver --label bedside --mode training
```

The first command creates missing WAVs in `audio/`. Reuse them to compare the same voice across runs.
The second command runs the encounter and writes JSON and two headless screenshots to `results/`.
Use a different label to keep each run. Both directories are ignored by Git.

See the [measurement guide](../../docs/VOICE-PROBE.md) for setup, metric definitions and reference runs.
