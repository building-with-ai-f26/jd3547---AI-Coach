# Networking résumé highlights — December 7, 2026

Jason clarified that networking preparation should show the résumé filtered for the conversation, with talking points from several relevant experiences. A single story and a source-quotation drawer were not enough.

## Current implementation

- A lens is inferred from the audience and can be edited. Changing it does not make an AI call. Manual choices remain until explicitly refreshed; replacing unsaved conversation settings requires confirmation.
- New networking drafts review all saved experience summaries and reflections in the existing single model request. The introduction/example remain grounded in selected excerpts; a separate section provides up to six relevant experiences with one or two talking points each. The user explicitly approved sending the whole saved experience library to OpenRouter when Draft is clicked. Original PDF passages, import candidates, and the private book guide are excluded.
- Each highlighted experience has its own exact source references. References cannot be swapped during review. Wording can be edited and cards can be omitted, including all cards. Matching quotations check provenance, not the truth of every interpretation.
- The provider chooses request-local source labels; the server attaches the exact saved text before validation. Labels never become saved artifact fields. Unknown, duplicate, and cross-experience labels still fail.
- Optional `lens` and `highlights` fields survive keep/export/restore. Old backups keep their original shape. Editing an experience used only by a highlight still marks the saved brief as needing review.
- Existing briefs display clearly labeled local word matches from the current library until a fresh AI draft is made. These are not retroactively described as AI-generated or saved highlights.
- The experience inspector shows grouped talking points, with source/review notes collapsed separately. Original descriptions/reflections remain accessible. Inline qualifications are preserved; no personal experience text is rewritten by this cleanup.

## Verification

- Twenty-one focused JavaScript checks passed, including scanning the last of 24 experiences, lens overrides, exact source preservation, and exclusion of bookkeeping.
- Twenty-eight focused Python networking checks passed with mocked providers, including old/new export round trips, source-change invalidation, review edits/omissions, unknown/mismatched evidence rejection, safe diagnostics without provider text, mixed-card numeric recovery, all-invalid rejection, and omission-count spoofing/persistence checks.
- UI syntax and diff whitespace checks passed. Local browser verified inferred medtech lens, manual override preservation, and whole-library scope.
- The first live check returned a validation error; the original specific reason was not retained. Fixed-category diagnostics were added without logging provider text. The follow-up failed with `highlights:quote_mismatch`; work paused under AGENTS.md and Jason approved the source-label repair. The next check passed opening evidence validation but failed at `highlights:unsupported_number`. No invalid draft was kept; the absent provider response means the actual number/formatting cause is unknown.
- Recovery preserves passing cards only after every card passes structure and exact-source validation. A card with a numeric-only failure is omitted in full, with a fixed omission notice during review; its rejected text is never retained. No surviving cards means an error. This does not relax number checks or add automatic model retries.
- One further local live-provider check succeeded after recovery: the request reviewed 24 saved experiences, returned five editable medtech-relevant cards, and explicitly reported one omitted card. The review screen showed no request error. The draft remains pending for Jason to review; no generated wording was accepted on his behalf. The screenshot stays outside the public repository. This single check does not establish general model reliability or semantic accuracy.

## Deployment

- Jason approved push and deployment. Revision `47480227f357ab65f62c90badc27e9cfd5652ae1` was pushed to `main` and deployed to the existing Render service as `dep-dcbampm8bjmc73cpdkg0`. Render reported **Deploy succeeded | Live** on December 7, 2026, with a 7:49:42 AM Eastern start and 1m 21s duration.
- Production `/health` returned 200. The three changed JavaScript/CSS assets matched the release files exactly. An isolated, fixed fictional workflow completed draft → keep → export with two highlights and no model calls; a separate session stayed empty. The first HTTP harness attempt omitted the required request header and was rejected with 403; adding the documented header made the check pass. No application protection was changed.
- The old live session had already expired before deployment. Restored the private December 6 backup: 24 experiences, one core narrative, two origin stories, one anecdote, and two existing networking briefs. A fresh browser export matched the complete backup JSON exactly. A new private backup was saved outside the public repository. The new personal draft remains in the separate local preview for review and was not silently kept.
- Automatic deployment remains off; no hosting, secret, analytics, or spending settings changed. No course submission was made by this release.
