# URL import and interview scoring validation

Historical validation of the initial URL-import/scoring change. Subsequent translation, retry scoring and local interviewer speech are covered in [interview-upgrade-validation.md](interview-upgrade-validation.md).

Validated on Windows on 2026-12-10 with the installed Electron/Python runtime and a freshly published .NET core. The Codex provider used its existing signed-in session. All interview material was synthetic.

## Automated checks

- `node --test tests/url-import.cjs tests/self-practice.cjs tests/realtime.cjs`: passed. Covers public-address restrictions, redirect validation, access errors, size limits, answer evidence, bounded scores, draft retry, 20-round sessions, and existing Realtime behavior.
- `python tests/web_document.py`: three tests passed. Covers HTML entities, removal of scripts/navigation, login/empty-page rejection, and oversized content.
- JavaScript syntax checks and `git diff --check`: passed.
- `.NET 10` Release, `win-x64`, self-contained publish: passed.

## Native desktop flow

1. Fetched a public HTML page through the new URL field, displayed its source and editable preview, edited the preview to an explicitly synthetic résumé, and applied it. This validates extraction and preview/edit/apply behavior; the synthetic résumé was not the website's original content.
2. Selected two questions and started the existing Codex provider. It asked which data-quality checks were used in a Python CSV import pipeline, then followed up on duplicate invoice IDs mentioned in the confirmed answer.
3. Submitted an intentionally incomplete answer about retaining the first duplicate without checking other fields. Scoring completed: relevance 22, specificity 17, reasoning 12, clarity 22, total 73/100. Every criterion's quote was validated against its candidate turn. This is one stochastic example, not a calibrated scoring benchmark.
4. Inspected the rendered scorecard, followed its link back to the original answer, reopened the saved session, and exported Markdown through the native Save dialog. The export contains the transcript and all four scoring sections.

## Limits

URL import reads public HTTPS HTML, plain text and PDFs without browser cookies or JavaScript execution. LinkedIn authenticated profiles, access challenges and client-rendered pages may require pasted text or a PDF. No signed-in LinkedIn profile was used in this validation. Network import is restricted to public IPv4 addresses and default HTTPS port.

The interview remains a turn-based text/record-and-transcribe workflow. This change does not add live spoken AI-interviewer audio. Scores are practice feedback and may vary between model runs. Native UI validation used Traditional Chinese; English strings and export formatting are provided, but a second English native session was not run.
