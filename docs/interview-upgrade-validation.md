# Translation, retry scoring and interviewer speech validation

Validated on Windows on 2026-12-10 using the existing signed-in Codex provider, synthetic interview material, and Windows speech synthesis. This extends the earlier URL-import validation.

## Automated checks

- `node --test tests/question-consistency.cjs tests/practice-review.cjs tests/interviewer-voice.cjs tests/self-practice.cjs tests/url-import.cjs tests/realtime.cjs tests/live-cues.cjs tests/audit-realtime.cjs`: all 18 tests/groups passed.
- `python tests/web_document.py`: all three tests passed.
- JavaScript syntax checks, `git diff --check`, and .NET 10 self-contained Release publish for Windows x64 passed.
- `node tests/interview-integration.cjs .build/interview-upgrade-core/Intervu.Core.exe .build/interview-upgrade-validation`: passed with real Codex requests and local English/Chinese WAV generation. Generated receipts are local build artifacts, not committed credentials or user interview records.

The tests cover temporal translation checks and retry limits, evidence validation, critical-issue scoring caps, unchanged original answers, negative score differences, stale retry submissions, failed speech cleanup, and stopping playback before microphone access. The microphone interlock was exercised in a JavaScript unit test, not by recording user audio.

## Real provider results

Past, hypothetical and future questions retained their intent in Chinese. For example, “How did you handle duplicate invoice IDs?” became “你當時是怎麼處理重複的發票編號的？” A two-round synthetic interview retained the same English question and its stored Chinese translation through follow-up, scoring and replay.

The deliberately unsafe invoice-deletion answers received 68/100 overall and two evidence-backed critical issues. A joint comparison of the original second answer and a revised answer scored 53 → 61 (+8). The revised answer admitted that safeguards were only planned, so the historical issue remained flagged. The original transcript and session score were preserved. These are individual stochastic results, not a calibrated benchmark or a guarantee that retries improve scores.

English and Chinese WAV files were generated and structurally checked. The installed desktop app was updated with the published core and desktop sources. Native UI inspection confirmed automatic Chinese question playback, manual English playback, the stop control, critical-issue display, per-question feedback, and the retry history with both answers and four dimension differences. The native UI retry submission itself was not repeated; the real-provider integration test exercised that backend flow.

## Limits

Translation validation uses conservative intent checks and cannot prove semantic equivalence for arbitrary wording. Scores remain practice feedback. Speech uses installed Windows voices and language packs, adds no speech API charge, and is turn-based rather than full-duplex. This validation did not remeasure live meeting transcription or hint latency, and did not run the CDP desktop smoke script.
