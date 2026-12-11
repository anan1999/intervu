"""Local provisional interviewer captions; the final Whisper transcript is stored separately."""
import os
from contextlib import chdir
from pathlib import Path
import sys


class CaptionStream:
    def __init__(self, model_dir):
        engine=Path(sys.executable).resolve().parent.parent/"stream-engine"
        sys.path.insert(0,str(engine))
        self.dll_paths=[os.add_dll_directory(str(folder)) for folder in (engine/"bin",engine/"Scripts") if folder.is_dir()]
        import sherpa_onnx
        from opencc import OpenCC
        self.convert=OpenCC("s2twp").convert
        # The native token loader uses narrow Windows paths. Load using ASCII
        # basenames, before acquisition threads start, then restore the working directory.
        with chdir(model_dir):
            self.rec=sherpa_onnx.OnlineRecognizer.from_transducer(
                tokens="tokens.txt",encoder="encoder-epoch-99-avg-1.int8.onnx",
                decoder="decoder-epoch-99-avg-1.onnx",joiner="joiner-epoch-99-avg-1.int8.onnx",
                num_threads=2,sample_rate=16000,feature_dim=80,decoding_method="greedy_search",provider="cpu")
        self.reset()

    def reset(self):
        self.stream=self.rec.create_stream()
        self.text=""
        self.samples=0
        self.changed_at=0

    def final_tokens(self):
        result=self.rec.get_result_all(self.stream)
        return dict(tokens=list(result.tokens),times=list(result.timestamps),scores=list(result.ys_probs),
                    stable_ms=(self.samples-self.changed_at)/16)

    def push(self, pcm):
        self.samples+=len(pcm)
        self.stream.accept_waveform(16000,pcm)
        while self.rec.is_ready(self.stream):
            self.rec.decode_stream(self.stream)
        value=self.convert(self.rec.get_result(self.stream)).strip()
        if value and value!=self.text:
            self.text=value
            self.changed_at=self.samples
            return value
