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
    def test_streaming_fast_path_requires_matching_chinese_boundary_stability_and_acoustic_confidence(self):
        text="關於上一段"
        stream=text+" HOW DID YOU TEST THE CAMERA"
        labels=list(text)+[" HOW"," DID"," YOU"," TEST"," THE"," CAMERA"]
        scores=dict(tokens=labels,times=[i*.2 for i in range(len(labels))],scores=[-.6]*len(labels),stable_ms=320)
        self.assertEqual(worker.stable_mixed_clause(text,stream,scores,1.0,2.3,False),
                         text+" How did you test the camera?")
        for uncertain in [{**scores,"stable_ms":100},{**scores,"scores":[-.6]*(len(labels)-1)+[-2.3]}]:
            self.assertIsNone(worker.stable_mixed_clause(text,stream,uncertain,1.,2.3,False))
        self.assertIsNone(worker.stable_mixed_clause(text+"再",stream,scores,1.,2.3,False))
        self.assertIsNone(worker.stable_mixed_clause(text,stream,scores,.2,2.3,False))
        self.assertIsNone(worker.stable_mixed_clause(text,text+" WHO APPROVE THE RELEASE",scores,1.,2.3,False))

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

    def test_second_language_can_be_detected_from_acoustics_without_a_streaming_anchor(self):
        import numpy as np
        signal=np.r_[np.full(16000,.04),np.zeros(2400),np.full(20000,.05)]
        class Model:
            probability=.90
            def transcribe(self,clip,**kwargs):
                assert kwargs["language"] is None and len(clip)<len(signal)
                row=types.SimpleNamespace(text="Who owns the migration?",avg_logprob=-.35,no_speech_prob=.05)
                return [row],types.SimpleNamespace(language="en",language_probability=self.probability)
        model=Model()
        self.assertEqual(worker.recover_question_tail(model,signal,"就前一次討論","就前一次討論"),
                         "就前一次討論 Who owns the migration?")
        model.probability=.35
        self.assertEqual(worker.recover_question_tail(model,signal,"就前一次討論",""),"就前一次討論")

    def test_declarative_confirmation_requires_independent_agreement(self):
        import numpy as np
        signal=np.r_[np.full(16000,.04),np.zeros(2400),np.full(20000,.05)]
        class Model:
            def transcribe(self,audio,**kwargs):
                return [types.SimpleNamespace(text="So you signed off on production.",avg_logprob=-.3,no_speech_prob=.1)],None
        prefix="先去任一下"
        stream="先確認一下 SO YOU SIGNED OFF ON PRODUCTION"
        self.assertEqual(worker.recover_question_tail(Model(),signal,prefix,stream),"先確認一下 So you signed off on production?")
        for alt in [stream.replace("PRODUCTION","BUDGET"),stream.replace("先確認一下","所以")]:
            self.assertEqual(worker.recover_question_tail(Model(),signal,prefix,alt),prefix)

    def test_reported_speech_without_stream_tokens_requires_acoustic_language_confidence(self):
        import numpy as np
        signal=np.r_[np.full(16000,.04),np.zeros(2400),np.full(20000,.05)]
        class Model:
            probability=.9
            def transcribe(self,audio,**kwargs):
                return [types.SimpleNamespace(text="My manager asked me why it failed.",avg_logprob=-.3,no_speech_prob=.1)],types.SimpleNamespace(language="en",language_probability=self.probability)
        prefix="先聽當時的原話"
        model=Model()
        self.assertEqual(worker.recover_question_tail(model,signal,prefix,prefix),prefix+" My manager asked me why it failed.")
        model.probability=.3
        self.assertEqual(worker.recover_question_tail(model,signal,prefix,prefix),prefix)

    def test_confirming_tail_matches_negation_scope_and_acoustic_boundary(self):
        import numpy as np
        signal=np.r_[np.full(16000,.04),np.zeros(3200),np.full(16000,.04)]
        stream="先確認一下 SO YOU DID NOT APPROVE THE BUDGET"
        meta=dict(tokens=["先","確","認","一","下"," SO"," BUDGET"],times=[.1,.2,.4,.6,.9,1.3,2.05],scores=[-.4]*7,stable_ms=350)
        class Decoder:
            text="So you did not approve the budget."
            def transcribe(self,pcm,**kw):
                assert len(pcm)<len(signal) and kw["language"]=="en"
                return [types.SimpleNamespace(text=self.text,avg_logprob=-.3,no_speech_prob=.01)],None
        d=Decoder()
        self.assertEqual(worker.verified_mixed_question(d,signal,stream,meta,str),"先確認一下 So you did not approve the budget?")
        for other in ["So you did approve the budget.","So you did not approve the project."]:
            d.text=other
            self.assertIsNone(worker.verified_mixed_question(d,signal,stream,meta,str))
        d.text="So you did not approve the budget."
        for bad in [{**meta,"stable_ms":50},{**meta,"scores":[-3]*7},{**meta,"times":[.1,.2,.4,.6,1.3,1.6,2.05]}]:
            self.assertIsNone(worker.verified_mixed_question(d,signal,stream,bad,str))
        self.assertIsNone(worker.verified_mixed_question(d,signal,stream.replace("先確認一下","客戶曾經說"),meta,str))

    def test_repetition(self):
        self.assertTrue(worker.repetitive_transcript('這次是什麼時候我都想到'*12))
        self.assertTrue(worker.repetitive_transcript('Thank you for watching. '*20))
        self.assertTrue(worker.repetitive_transcript('我'*28))
        self.assertFalse(worker.repetitive_transcript('不不不，我當時沒有這樣做。我先量測延遲，再確認記憶體與精度。'))
        self.assertFalse(worker.repetitive_transcript('We measured latency five times. We measured memory separately.'))

    def test_spoken_correction_keeps_named_topic_and_requires_matching_prefix(self):
        import numpy as np
        signal=np.r_[np.full(16000,.04),np.zeros(2400),np.full(23000,.04)]
        alt="我改問題 WHO APPROVED THAT"
        meta=dict(tokens=["我","改","問","題"," WHO"," APPROVED"," THAT"],times=[.2,.45,.92,1.5,1.9,2.1,2.38],scores=[-.5]*7,stable_ms=300)
        class Decoder:
            zh="我改問。"
            en="Regarding the migration, who approved that?"
            def transcribe(self,pcm,**kw):
                line=self.zh if kw["language"]=="zh" else self.en
                return [types.SimpleNamespace(text=line,avg_logprob=-.3,no_speech_prob=.03)],None
        decoder=Decoder()
        def hear():return worker.verified_mixed_question(decoder,signal,alt,meta,str)
        self.assertEqual(hear(),"我改問 "+decoder.en)
        decoder.zh="我沒有改問";self.assertIsNone(hear())
        decoder.zh="我改問";decoder.en="Regarding the migration, who rejected that?"
        self.assertIsNone(hear())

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

    def test_compact_encoder_keeps_speech_tail_and_defers_uncertain_text(self):
        import numpy as np
        widths=[]
        class Model:
            def __init__(self,*args,**opts): pass
            def encode(self,features): widths.append(features.shape[-1])
            def transcribe(self,pcm,**kwargs):
                mel=np.zeros((80,3000),np.float32)
                mel[:,1340]=.35
                self.encode(mel)
                first=len(widths)==1
                part=types.SimpleNamespace(text="discard this" if first else "Who approved it?",
                                           avg_logprob=-1.1 if first else -.2)
                return [part],types.SimpleNamespace(language="en")
        with patch.dict(sys.modules,{'faster_whisper':types.SimpleNamespace(WhisperModel=Model),
            'opencc':types.SimpleNamespace(OpenCC=lambda _:types.SimpleNamespace(convert=lambda s:s))}),patch.object(worker,'emit') as emit:
            worker.transcriber('synthetic',{'interviewer':'en'},live=True)('interviewer',np.ones(32000,dtype=np.float32)*.04,100)
        self.assertEqual(widths,[1442,3000])
        rows=[call.kwargs['text'] for call in emit.call_args_list if call.args[0]=='segment']
        self.assertEqual(rows,['Who approved it?'])

if __name__=='__main__': unittest.main()
