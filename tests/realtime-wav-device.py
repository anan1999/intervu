"""Pace annotated WAVs through Desk's actual dual-source capture callbacks and live ASR."""
import importlib.util
import json
from pathlib import Path
import sys
import threading
import time
from types import SimpleNamespace
import wave

import numpy as np

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("desk_audio", root/"audio/worker.py")
desk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desk)


class Stream:
    def __init__(self, callback):
        self.callback = callback
        self.active = False

    def start_stream(self): self.active = True
    def stop_stream(self): self.active = False
    def is_active(self): return self.active
    def close(self): self.active = False


class Devices:
    def __init__(self):
        self.streams = {}

    def get_device_info_by_index(self, index):
        return dict(isLoopbackDevice=index == 1, maxInputChannels=1, defaultSampleRate=16000)

    def open(self, **settings):
        stream = Stream(settings["stream_callback"])
        self.streams[settings["input_device_index"]] = stream
        return stream


def samples(path):
    with wave.open(str(path), "rb") as wav:
        assert wav.getsampwidth() == 2
        pcm = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").astype(np.float32)
        return desk.to_16k(pcm.reshape(-1, wav.getnchannels()).mean(axis=1)/32768, wav.getframerate())


def pacer(devices, clips):
    frame = 800
    end = 0
    chunks = []
    marks = []
    for clip in clips:
        pcm = samples(clip["path"])
        start = max(0, end + round(16*clip["gapMs"]))
        # Reference endpoint: last audible 10 ms bin at RMS >= .003. Remove
        # SAPI's trailing padding so requested overlaps refer to audible speech.
        windows = np.pad(pcm, (0, -len(pcm) % 160)).reshape(-1, 160)
        voiced = np.flatnonzero(np.square(windows).mean(axis=1) >= .003**2)
        assert len(voiced), "Silent test fixture"
        pcm = pcm[voiced[0]*160:(voiced[-1]+1)*160]
        clip_end = start + len(pcm)
        end = max(end, clip_end)
        chunks.append((start, clip_end, 1 if clip["role"] == "interviewer" else 0, pcm))
        marks.extend([(start,"start",clip),(clip_end,"end",clip)])
    tracks = np.zeros((2, end + 16000*2), dtype=np.float32)
    for start, stop, track, pcm in chunks:
        tracks[track, start:stop] += pcm
    while len(devices.streams) < 2 or not all(s.active for s in devices.streams.values()):
        time.sleep(.005)
    origin = time.perf_counter()
    for i in range(0, tracks.shape[1], frame):
        time.sleep(max(0, origin+(i+frame)/16000-time.perf_counter()))
        for pos, mark, clip in marks:
            if i <= pos < i+frame:
                desk.emit("reference", seq=clip["seq"], q=clip["q"], role=clip["role"], mark=mark,
                          audioMs=pos/16, elapsedMs=(i+frame-pos)/16)
        for track, stream in devices.streams.items():
            values = tracks[track, i:i+frame]
            stream.callback(np.pad(values, (0, frame-len(values))).tobytes(), frame, None, 0)
    desk.emit("fixtureFinished")


if __name__ == "__main__":
    model = Path(sys.argv[1])
    scene = json.loads(Path(sys.argv[2]).read_text("utf-8"))
    recognize = desk.transcriber(model, {"interviewer":scene["language"], "candidate":"auto"}, live=True)
    devices = Devices()
    thread = threading.Thread(target=pacer, args=(devices, scene["clips"]), daemon=True)
    thread.start()
    desk.capture(SimpleNamespace(mic=0, loop=1, model=model, realtime="--text-only" not in sys.argv[3:]),
                 devices, SimpleNamespace(paFloat32=1, paContinue=0), recognize)
