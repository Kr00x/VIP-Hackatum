"""Measure a real Realtime encounter through a headless browser and a synthetic microphone."""

import argparse
import json
import re
import statistics
import time
from pathlib import Path
from playwright.sync_api import sync_playwright


HERE = Path(__file__).resolve().parent
ORDINARY_TURNS = ("q1", "q2", "q3", "q4", "empathy")
START = "output_audio_buffer.started"
STOP = "output_audio_buffer.stopped"
CLEAR = "output_audio_buffer.cleared"
INIT = r"""
const probe = window.probe = {
  events: [], transcript: [], tools: [], trust: [], errors: [], peak: 0, on: false,
};
const now = () => performance.now();
let previous = now();
const frames = [];
function frame(t) {
  frames.push(t - previous);
  if (frames.length > 600) frames.shift();
  previous = t;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.frameMs = () => Math.round(frames.reduce((a, b) => a + b, 0) / frames.length);

let mic, destination;
navigator.mediaDevices.getUserMedia = async options => {
  if (!options.audio) throw new DOMException('Keyboard mode', 'NotAllowedError');
  mic = new AudioContext();
  destination = mic.createMediaStreamDestination();
  // Pure silence can suppress outgoing audio packets and prevent end-of-speech detection.
  const noise = mic.createBuffer(1, mic.sampleRate * 2, mic.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * 0.0008;
  const floor = mic.createBufferSource();
  floor.buffer = noise;
  floor.loop = true;
  floor.connect(destination);
  floor.start();
  await mic.resume();
  return destination.stream;
};
window.say = async name => {
  const response = await fetch('/__probe/' + name + '.wav');
  const player = mic.createBufferSource();
  player.buffer = await mic.decodeAudioData(await response.arrayBuffer());
  player.connect(destination);
  player.start();
  const t = now();
  probe.events.push({type: 'test.say', name, t, seconds: player.buffer.duration});
  return t;
};

const events = new Set(['input_audio_buffer.speech_started', 'input_audio_buffer.speech_stopped',
  'output_audio_buffer.started', 'output_audio_buffer.stopped', 'output_audio_buffer.cleared',
  'response.done', 'error', 'session.updated']);
window.RTCPeerConnection = class extends window.RTCPeerConnection {
  constructor(...args) {
    super(...args);
    this.addEventListener('track', e => {
      if (e.track.kind !== 'audio') return;
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      ctx.createMediaStreamSource(e.streams[0] ?? new MediaStream([e.track])).connect(analyser);
      ctx.resume();
      const data = new Float32Array(analyser.fftSize);
      setInterval(() => {
        analyser.getFloatTimeDomainData(data);
        for (const sample of data) probe.peak = Math.max(probe.peak, Math.abs(sample));
      }, 50);
    });
  }
  createDataChannel(...args) {
    const channel = super.createDataChannel(...args);
    channel.addEventListener('message', e => {
      const msg = JSON.parse(e.data);
      if (events.has(msg.type)) probe.events.push({
        type: msg.type, t: now(), status: msg.response?.status, error: msg.error?.message,
      });
      if (msg.type === 'output_audio_buffer.started') probe.on = true;
      if (['output_audio_buffer.stopped', 'output_audio_buffer.cleared'].includes(msg.type)) probe.on = false;
    });
    return channel;
  }
};
const hook = setInterval(() => {
  const bus = window.vipBus;
  if (!bus) return;
  clearInterval(hook);
  bus.on('transcript', line => probe.transcript.push({t: now(), speaker: line.speaker, text: line.text}));
  bus.on('patient:tool', call => probe.tools.push({t: now(), name: call.name, args: call.args}));
  bus.on('trust:change', change => probe.trust.push({t: now(), ...change}));
  bus.on('error', e => probe.errors.push(e.message));
  bus.on('voice:caption', line => { probe.liveText = line.text; });
}, 50);
"""


def wait_event(page, kind, since, timeout=60000):
    event = page.wait_for_function(
        "([kind, since]) => probe.events.find(e => e.type === kind && e.t >= since)",
        arg=[kind, since], timeout=timeout,
    )
    return event.json_value()["t"]


def measure(result, trace):
    events = trace["events"]
    latencies = []
    speech_end = None
    for event in events:
        if event["type"] == "input_audio_buffer.speech_stopped":
            speech_end = event["t"]
        elif event["type"] == START and speech_end is not None:
            latencies.append(round(event["t"] - speech_end))
            speech_end = None

    waits = []
    utterances = [e for e in events if e["type"] == "test.say"]
    for index, question in enumerate(utterances):
        if question["name"] not in ORDINARY_TURNS:
            continue
        end = question["t"] + question["seconds"] * 1000
        next_turn = utterances[index + 1]["t"] if index + 1 < len(utterances) else float("inf")
        # Match the reference probe's 200 ms tolerance for an early response near the WAV end.
        start = next((e["t"] for e in events if e["type"] == START and end - 200 < e["t"] < next_turn), None)
        if start is not None:
            waits.append(round(start - end))
    result.update(
        latency_ms_speech_end_to_audio_start=latencies,
        latency_median_ms=statistics.median(latencies) if latencies else None,
        wait_ms_question_end_to_voice=waits,
        cancelled_responses=sum(e.get("status") == "cancelled" for e in events if e["type"] == "response.done"),
        audio_peak=round(trace["peak"], 3),
        api_errors=[e for e in events if e["type"] == "error"],
        app_errors=trace["errors"], transcript=trace["transcript"], tools=trace["tools"],
        trust=trace["trust"], events=events,
    )


def run(args):
    audio = HERE / "audio"
    if any(not (audio / f"{name}.wav").is_file() for name in (*ORDINARY_TURNS, "q5", "interjection")):
        raise SystemExit("Missing WAV files. Run make_questions.py first.")
    out = HERE / "results"
    out.mkdir(exist_ok=True)
    result = dict(vars(args), started=time.strftime("%Y-%m-%d %H:%M:%S"), ok=False,
                  interrupt_ms_to_silence=None, console_errors=[])
    with sync_playwright() as playwright:
        # Software rendering can take ~1 s per frame and quantize all browser event times.
        browser = playwright.chromium.launch(channel="chromium", headless=True, args=[
            "--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required",
        ])
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        context.add_init_script(INIT)
        page = context.new_page()
        page.route("**/__probe/*.wav", lambda route: route.fulfill(
            path=audio / route.request.url.rsplit("/", 1)[1], content_type="audio/wav"))
        page.on("pageerror", lambda err: result["console_errors"].append(str(err)[:300]))
        page.on("console", lambda msg: result["console_errors"].append(msg.text[:300]) if msg.type == "error" else None)
        try:
            page.goto(args.url, wait_until="domcontentloaded")
            page.locator(f'input[value={json.dumps(args.case)}]').check()
            if args.mode == "test":
                page.get_by_text("Test", exact=True).first.click()
            page.get_by_role("button", name="Review scenario").click()
            page.get_by_role("button", name="Begin encounter").click()
            page.wait_for_function("probe.events.some(e => e.type === 'session.updated' || e.type === 'output_audio_buffer.stopped')", timeout=60000)
            page.wait_for_timeout(4000)
            page.wait_for_function("!probe.on", timeout=60000)
            for name in ORDINARY_TURNS:
                said = page.evaluate("name => say(name)", name)
                started = wait_event(page, START, said)
                if name == "q4":
                    # Older app versions have no live captions. Still capture their playback for comparison.
                    # Let the HUD's entry animation settle while the patient is still speaking.
                    page.wait_for_function(
                        "t => !probe.on || performance.now() - t >= 800", arg=started)
                    page.screenshot(path=out / f"{args.label}-speaking.png")
                    result["speaking_screenshot"] = page.evaluate("""() => ({
                      during_playback: probe.on, live_text: probe.liveText || '',
                      visible_text: document.querySelector('.vip-caption:not([hidden])')?.textContent || '',
                      patient_rows: probe.transcript.filter(line => line.speaker === 'patient').length
                    })""")
                wait_event(page, STOP, started)
                page.wait_for_timeout(2500)  # Let observer bookings and state changes settle.
                if name == "q4":
                    result["after_caption"] = page.evaluate("""() => {
                      const patients = probe.transcript.filter(line => line.speaker === 'patient');
                      const text = patients.at(-1)?.text;
                      const rows = Array.from(document.querySelectorAll('.vip-turns li p'));
                      return {text, patient_rows: patients.length,
                        matching_rows: rows.filter(row => row.textContent === text).length};
                    }""")

            said = page.evaluate("say('q5')")
            wait_event(page, START, said)
            page.wait_for_timeout(1500)
            if not page.evaluate("probe.on"):
                raise RuntimeError("The long reply ended before the interjection.")
            interject = page.evaluate("say('interjection')")
            result["interject_at"] = interject
            cleared = wait_event(page, CLEAR, interject, 30000)
            result["interrupt_ms_to_silence"] = round(cleared - interject)
            resumed = wait_event(page, START, cleared)
            wait_event(page, STOP, resumed)
            page.wait_for_timeout(2500)
            page.screenshot(path=out / f"{args.label}-after-interruption.png")
            if not page.evaluate("probe.peak > 0"):
                raise RuntimeError("No audio samples detected on the remote track.")
            result["ok"] = True
        except Exception as error:
            result["failure"] = str(error)[:500]
        finally:
            trace = page.evaluate("window.probe")
            result["frame_ms"] = page.evaluate("frameMs()")
            browser.close()
    measure(result, trace)
    path = out / f"{args.label}.json"
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(path)
    print(json.dumps({k: v for k, v in result.items() if k not in ("events", "transcript", "trust", "tools")}, ensure_ascii=False))
    for line in result["transcript"]:
        print(f"{line['speaker']:8} {line['text']}")
    print("Trust changes:", result["trust"])
    print("Tool bookings:", result["tools"])
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:5174/")
    parser.add_argument("--case", default="stroke-truck-driver")
    parser.add_argument("--label", default="probe")
    parser.add_argument("--mode", choices=("training", "test"), default="training")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", args.label):
        parser.error("--label must be a filename stem using letters, digits, dots, hyphens or underscores.")
    raise SystemExit(run(args))
