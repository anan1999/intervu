"""Regression checks for repetitive Whisper output, without microphone access."""
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('worker', Path(__file__).parents[1]/'audio/worker.py')
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

class Quality(unittest.TestCase):
    def test_mixed_tail_requires_pause_independent_anchor_and_a_question(self):
        import numpy as np
        signal=np.r_[np.full(16000,.04),np.zeros(2400),np.full(20000,.05)]
        prefix="我想了解的是"
        alternative=prefix+" 還要怎麼 CAMERA"
        class Model:
            output="How did you test the camera?"
            def transcribe(self,audio,**kwargs):
                assert kwargs["language"]=="en" and len(audio)<len(signal)
                return [types.SimpleNamespace(text=self.output,avg_logprob=-.3,no_speech_prob=.1)],None
        model=Model()
        self.assertEqual(worker.recover_question_tail(model,signal,prefix,alternative),prefix+" "+model.output)
        self.assertEqual(worker.recover_question_tail(model,np.full(40000,.04),prefix,alternative),prefix)
        model.output="How many tests did you run?"
        self.assertEqual(worker.recover_question_tail(model,signal,prefix,alternative),prefix)
        model.output="Thank you for watching the camera."
        self.assertEqual(worker.recover_question_tail(model,signal,prefix,alternative),prefix)

    def test_repetition(self):
        self.assertTrue(worker.repetitive_transcript('這次是什麼時候我都想到'*12))
        self.assertTrue(worker.repetitive_transcript('Thank you for watching. '*20))
        self.assertTrue(worker.repetitive_transcript('我'*28))
        self.assertFalse(worker.repetitive_transcript('不不不，我當時沒有這樣做。我先量測延遲，再確認記憶體與精度。'))
        self.assertFalse(worker.repetitive_transcript('We measured latency five times. We measured memory separately.'))

    def test_live_decoder_and_rejection(self):
        calls=[]
        class Model:
            def __init__(self,*a,**kw): pass
            def transcribe(self,pcm,**kw):
                calls.append(kw)
                return [types.SimpleNamespace(text='這次是什麼時候我都想到'*12)],types.SimpleNamespace(language='zh')
        with patch.dict(sys.modules,{'faster_whisper':types.SimpleNamespace(WhisperModel=Model),
            'opencc':types.SimpleNamespace(OpenCC=lambda _:types.SimpleNamespace(convert=lambda s:s))}), patch.object(worker,'emit') as emit:
            worker.transcriber('unused',{'candidate':'zh'},live=True)('candidate',[0]*32000,0)
            self.assertTrue(calls[0]['vad_filter'])
            self.assertLessEqual(calls[0]['max_new_tokens'],256)
            self.assertIn('warning',[c.args[0] for c in emit.call_args_list])
            emit.assert_any_call('gap',role='candidate',ms=0,endMs=2000,reason='repetitive_asr')
            self.assertFalse(any(c.args[0]=='segment' for c in emit.call_args_list))

if __name__=='__main__': unittest.main()
