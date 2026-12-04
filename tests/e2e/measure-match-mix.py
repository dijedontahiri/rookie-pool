"""Measure the real game outputs captured by match-mix.mjs and export a listening excerpt."""

import argparse
import json
import math
import subprocess
import sys
import tempfile
import wave
from array import array
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "packages" / "audio"))
from produce_relaunch import ff, loudness


def measure_room(recording, window, decoded):
    begin, end = (value / 1000 for value in window)
    begin += 0.1
    end -= 0.1
    ff("-i", recording, "-ss", begin, "-to", end, "-vn", "-ac", 1, "-c:a", "pcm_s16le", decoded)
    with wave.open(str(decoded), "rb") as wav:
        samples = array("h", wav.readframes(wav.getnframes()))
    rms = math.sqrt(sum(value * value for value in samples) / len(samples)) / 32768
    integrated, peak = loudness(decoded)
    return {"startSeconds": round(begin, 3), "endSeconds": round(end, 3),
            "integratedLUFS": integrated, "peakDBTP": peak, "rmsDBFS": round(20 * math.log10(rms), 2)}


def measure(output, model):
    game = json.loads((output / "game-mix.json").read_text())
    take = game["uninterrupted"]
    marks = {mark["name"]: mark["t"] for mark in reversed(take["marks"])}
    start = max(0, (marks["rookie:commentary"] - take["recordAt"]) / 1000 - 0.12)
    end = (marks["rookie:impact"] - take["recordAt"]) / 1000 + 1.15
    original = output / "full-match-mix.webm"
    excerpt = output / "ROOKIE27-table-audio.mp3"
    ff("-i", original, "-ss", start, "-to", end, "-vn", "-c:a", "libmp3lame", "-b:a", "160k", excerpt)

    with tempfile.TemporaryDirectory(dir=output) as temp:
        decoded = Path(temp) / "measurement.wav"
        rooms = {room: measure_room(output / "real-table-mix.webm", window, decoded)
                 for room, window in game["quietWindows"].items()}
        transcript = None
        if model:
            ff("-i", excerpt, "-ac", 1, "-ar", 16000, decoded)
            with (output / "capture-asr.log").open("w") as log:
                subprocess.run(["whisper-cli", "-m", model, "-f", decoded, "-l", "en", "-t", "3",
                                "-oj", "-of", output / "capture-asr"], stdout=log, stderr=log, check=True)
            segments = json.loads((output / "capture-asr.json").read_text())["transcription"]
            transcript = " ".join(segment["text"].strip() for segment in segments)
    report = {
        "release": game.get("offline", {}).get("build"), "actualMixClip": excerpt.name,
        "trimFromOriginalS": [round(start, 3), round(end, 3)], "speechInMixedCapture": transcript,
        "clipLUFSAndDBTP": loudness(excerpt), "uncutLUFSAndDBTP": loudness(original),
        "quietOutputInInterruptedCapture": rooms, "coldAttempt": game["silentEntry"],
        "mutedCaption": game["mutedCaption"], "cachedOfflineAudio": game.get("offline", {}).get("cached", []),
        "subtitlesOffsetMs": game["captionOffsetFromDispatchMs"], "providerRequests": game["providerRequests"],
        "browserErrors": game["errors"], "privateRoute": game["privateRoute"]
    }
    remote = output / "online" / "remote-director.json"
    if remote.exists():
        report["reconnect"] = json.loads(remote.read_text()).get("reconnectedAudio")
    (output / "sound-review.json").write_text(json.dumps(report, indent=2) + "\n")
    if rooms["lobby"]["integratedLUFS"] >= rooms["arena"]["integratedLUFS"] - 6:
        raise RuntimeError("The recorded clubhouse differs from the quiet arena by less than 6 LU")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--whisper-model", type=Path)
    args = parser.parse_args()
    print(json.dumps(measure(args.directory, args.whisper_model), indent=2))
