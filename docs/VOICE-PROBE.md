# Measuring the patient’s voice response

The probe plays seven English WAV files into a synthetic microphone in headless Chromium.
The app opens its usual Realtime WebRTC session. The probe samples the returning audio track,
records playback events, and saves the app transcript, tool calls and trust changes.
The default case is Frank Miller on the stroke unit (`stroke-truck-driver`). Three questions ask about smoking,
an empathic statement follows, and the last question interrupts a longer reply.

## Run it

Use Python 3.9 or later. Install Playwright with `pip install playwright`, then run
`playwright install chromium` in the same environment. The timings below used a Windows GPU.
Start the app with voice enabled and an OpenAI key on the server. Set `OPENAI_API_KEY`
in the shell for the one-time TTS step. Both TTS and the live encounter use the OpenAI API.
Run these commands from the repository root, substituting your app’s URL if necessary.

```sh
python scripts/voice-probe/make_questions.py
python scripts/voice-probe/voice_probe.py --url http://127.0.0.1:5174/ --case stroke-truck-driver --label bedside --mode training
```

The first command creates missing WAV files under `scripts/voice-probe/audio/`.
Reuse the same files in comparisons. The second command alone repeats the encounter.
Choose `training` or `test` for the mode. The prompts are written for the stroke case.
Choose a fresh label to keep each JSON report and both screenshots in `scripts/voice-probe/results/`.

## Reading the measurements

Each latency pairs Realtime’s detected end of speech with the next patient playback start.
The five question-end waits start at the end of the injected WAV and include turn detection.
The interruption time runs from the start of the interjection to the playback-buffer clear event.
These are browser timestamps. The audio peak independently confirms that sound reached the remote track.

| Reference run | Detected speech end to voice, median (individual values in ms) | Question end to voice (ms) | Interruption to silence |
| --- | --- | --- | --- |
| [Team original, port 5173, 01:33](voice-probe/team-original-gpu.json) | **914** (900, 1097, 1042, 914, 824, 1029, 692) | 3080, 1628, 3045, 3372, 2230 | 230 ms |
| [Alternative, default `near_field`, run 1, 01:38](voice-probe/ab-gpu-nah.json) | **948** (930, 1003, 954, 818, 948, 943, 960) | 1439, 1593, 2905, 1664, 1515 | 258 ms |
| [Alternative, `near_field`, run 2, 01:43](voice-probe/ab-gpu-nah-2.json) | **841** (1682, 758, 741, 868, 841, 1097, 835) | 2300, 1369, 2763, 1956, 1346 | 280 ms |
| [Alternative, noise reduction off, 01:41](voice-probe/ab-gpu-aus.json) | **907** (893, 735, 911, 836, 972, 1292, 907) | 2983, 1671, 2814, 3320, 2499 | 238 ms |

These training runs used `gpt-realtime-2.1` on 29 November 2026 and averaged 17 ms per frame.
The [additional stroke-case run at 01:43](voice-probe/klon-stroke-truck-driver.json) also averaged 17 ms.
Both versions took about 0.85–0.95 s from detected speech end to voice in the table.
Turn detection accounted for much of the perceived wait. With near-field noise reduction,
median question-end waits were 1.6 and 2.0 s, versus 2.8 s with it off and 3.0 s on the original.
The sample is small and uses one synthetic voice on one machine. It suggests a difference under those conditions.

In multi-sentence turns the patient sometimes started after the first sentence, then yielded
when the student continued. Runs saw one to three cancellations without a trust penalty.
For slower speakers the app supports `OPENAI_TURN_EAGERNESS=medium`. In the alternative runs,
the transcript showed three levels of smoking disclosure, the observer booked the empathic statement,
and the patient yielded to the interjection.

## Two measurement pitfalls

- **Software rendering.** The probe requests full Chromium with GPU rendering and D3D11.
  On the reference machine software rendering took about one second per frame and quantized event times.
  Check `frame_ms` before comparing runs.
- **Digital silence.** A quiet, continuous noise floor keeps the microphone stream sending packets
  between questions. With pure silence, Realtime may never detect the end of the sentence.
