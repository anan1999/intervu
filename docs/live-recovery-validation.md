# Live recognition, translation and reading recovery

Validated on Windows, 2026-12-10. This fixes repetitive local ASR output, translation backlog, and overly short live answers. Speaker roles still come from input channels, not voice identity: loopback is interviewer, microphone is candidate. Headphones help avoid cross-channel echo. Multiple speakers sharing one input are not diarized.

## Changes

- Live Whisper decoding uses speech VAD and a duration-bounded output budget. Pathological repeated hypotheses are rejected with a warning rather than silently rewritten as candidate speech. Pending ASR work is bounded to eight clips; overload explicitly reports skipped oldest audio.
- Translation has two slots and independent latest-turn cancellation per role, with a 20-second deadline. New speech supersedes unfinished translations on that channel. Originals remain saved; the UI shows unavailable status instead of permanent “Translating”. Ending a Realtime meeting cancels pending translations rather than draining their backlog.
- Realtime waits another 450 ms after VAD commit to combine nearby continuations. Prompts request a complete, grounded 3–5 sentence answer with relevant evidence and limitations, include up to ten role-labelled transcript segments, and retain the server's audio conversation context. Simple factual answers may be shorter.
- Completed reading cards are held automatically. Newer answers appear separately until selected; up to twelve completed answers can be revisited. Interrupted text remains readable. The transcript context shows the last twelve segments from both roles in chronological order.

## Checks

- `python tests/recognition_quality.py`: two regression tests passed, including the reported Chinese repetition pattern, repeated single characters, and ordinary non-repetitive speech.
- `node --test tests/realtime.cjs tests/realtime-context.cjs tests/live-reader.cjs tests/live-cues.cjs tests/audit-realtime.cjs`: seven tests/groups passed.
- `node tests/translation-recovery.cjs .build/live-repair-core/Intervu.Core.exe`: passed against a deliberately hanging local SSE endpoint. Verified independent channels, cancellation, timeout, retained originals and finish under three seconds.
- .NET self-contained Release publish, renderer syntax check and `git diff --check`: passed.
- Real installed Whisper model, bundled WAVs: 469 ms / 469 ms / 468 ms recognition compute for the English question, Chinese answer and English follow-up. Synthetic silence and low-level noise produced no transcript. These timings exclude acquisition, segmentation, translation and UI display.
- Real Realtime API with paced synthetic WAVs: first text 1.978 s / 2.528 s after question end; complete answers 2.400 s / 3.120 s. Both answers contained three sentences; no API errors. This isolated API run did not include concurrent Codex translations or physical microphone capture. It is a small sample, not a latency guarantee or comprehensive answer-quality evaluation.
- Updated the installed desktop/core/worker, reopened the app, inspected the source-routing and held-answer explanation, and restored the user's existing Act preparation fields. Reading-state behavior was regression-tested in a JavaScript VM; native live audio and echo behavior were not retested.

Existing saved recognition errors are preserved as historical records. The safeguards reduce these failure modes but cannot guarantee transcription accuracy, correct voice attribution with shared audio, or factual model output.
