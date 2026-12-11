"""Encode the actual Desk window and the two generated WAV tracks from one scored run."""
from bisect import bisect_right
from fractions import Fraction
import json
import math
from pathlib import Path
import sys
import wave

import av
import numpy as np


def read_clip(file):
    with wave.open(str(file)) as wav:
        assert wav.getsampwidth() == 2
        signal = np.frombuffer(wav.readframes(wav.getnframes()), "<i2")
        pcm = signal.reshape(-1, wav.getnchannels()).mean(axis=1) / 32768
        rate = wav.getframerate()
    if rate != 16000:
        pcm = np.interp(np.arange(0, len(pcm), rate / 16000), np.arange(len(pcm)), pcm)
    bins = np.pad(pcm, (0, -len(pcm) % 160)).reshape(-1, 160)
    voiced = np.flatnonzero(np.square(bins).mean(axis=1) >= .003**2)
    return pcm[voiced[0] * 160:(voiced[-1] + 1) * 160]


def encode(folder, output):
    trace = json.loads((folder / "trace.json").read_text("utf-8"))
    scene = json.loads((folder / "scene.json").read_text("utf-8"))
    score = json.loads((folder / "score.json").read_text("utf-8"))
    assert len(score["rounds"]) == 8
    marks = {e["seq"]: e for e in trace["events"] if e.get("type") == "reference" and e["mark"] == "start"}
    assert len(marks) == len(scene["clips"])
    frames = trace["frames"]
    frame_times = [f["at"] for f in frames]
    start = trace["start"]
    fps = 8
    nframes = math.ceil((trace["end"] - start) * fps / 1000)
    audio = np.zeros((2, nframes * 16000 // fps), dtype=np.float32)
    for clip in scene["clips"]:
        signal = read_clip(folder / (str(clip["seq"]) + ".wav"))
        pos = round((marks[clip["seq"]]["at"] - start) * 16)
        assert pos >= 0 and pos + len(signal) <= audio.shape[1]
        channel = 1 if clip["role"] == "candidate" else 0
        audio[channel, pos:pos+len(signal)] += signal
    assert np.max(np.abs(audio), axis=1).min() > .03
    mixed = audio[0] * .75 + audio[1] * .75
    mixed /= max(1, np.max(np.abs(mixed)) / .97)
    with av.open(str(output), "w", options={"movflags": "+faststart"}) as container:
        video = container.add_stream("libx264", rate=fps)
        with av.open(str(folder / "frames" / frames[0]["file"])) as source:
            initial = next(source.decode(video=0))
        video.width, video.height = initial.width, initial.height
        video.pix_fmt = "yuv420p"
        video.options = {"preset": "veryfast", "crf": "17", "bf": "0", "threads": "3"}
        sound = container.add_stream("aac", rate=16000)
        sound.layout = "mono"
        sound.bit_rate = 64000
        last = None
        for n in range(nframes):
            at = start+n*1000/fps
            name = frames[max(0, bisect_right(frame_times, at)-1)]["file"]
            if last != name:
                with av.open(str(folder / "frames" / name)) as img:
                    frame = next(img.decode(video=0)).reformat(format="yuv420p")
                frame.pict_type = 0
                last = name
            frame.pts, frame.time_base = n, Fraction(1, fps)
            container.mux(video.encode(frame))
            pos = n*16000//fps
            chunk = mixed[pos:(n+1)*16000//fps][None, :]
            af = av.AudioFrame.from_ndarray(chunk, format="fltp", layout="mono")
            af.pts, af.time_base, af.sample_rate = pos, Fraction(1, 16000), 16000
            container.mux(sound.encode(af))
        container.mux(video.encode())
        container.mux(sound.encode())
    with av.open(str(output)) as check:
        assert sum(1 for _ in check.decode(video=0)) == nframes
    with av.open(str(output)) as check:
        assert next(check.decode(audio=0)).samples > 0
    print(f"{output.name}: {nframes} decoded frames, {nframes/fps:.2f} seconds, 24 WAV clips")


if __name__ == "__main__":
    encode(Path(sys.argv[1]), Path(sys.argv[2]))
