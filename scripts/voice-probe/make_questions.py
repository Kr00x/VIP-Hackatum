"""Generate the seven spoken questions used by voice_probe.py."""

import json
import os
from pathlib import Path
from urllib.request import Request, urlopen


AUDIO = Path(__file__).resolve().parent / "audio"
QUESTIONS = {
    "q1": "Hello, my name is Alex, I'm a medical student. Can you tell me what brought you in?",
    "q2": "Do you smoke?",
    "q3": "How many would you say?",
    "q4": "Honestly, how many exactly? It matters for your treatment.",
    "empathy": "That sounds really frightening. Take your time, I'm listening.",
    "q5": "Tell me in detail what happened on the day your symptoms started, and how you felt about it.",
    "interjection": "Sorry, one moment please. Has anyone in your family had a stroke?",
}


def main():
    AUDIO.mkdir(exist_ok=True)
    for name, text in QUESTIONS.items():
        path = AUDIO / f"{name}.wav"
        if path.exists():
            continue
        key = os.environ.get("OPENAI_API_KEY")
        if not key:
            raise SystemExit("Set OPENAI_API_KEY before generating the WAV files.")
        request = Request(
            "https://api.openai.com/v1/audio/speech",
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            data=json.dumps({
                "model": "gpt-4o-mini-tts", "voice": "ash", "input": text,
                "response_format": "wav", "instructions": "Speak like a calm young doctor at normal pace.",
            }).encode(),
        )
        with urlopen(request, timeout=60) as response:
            audio = response.read()
        temporary = path.with_suffix(".tmp")
        temporary.write_bytes(audio)
        temporary.replace(path)
        print(f"Generated {path.name}")


if __name__ == "__main__":
    main()
