# Build 5: Deploy & Demo Video

Due December 7, 2026 at noon, New York time. The required public log is in `docs/index.html#build5-log`; this file is supporting context.

## What shipped

Career Atlas turns reviewed résumé entries into a career map with a shared narrative and separate experience, origin-story, and anecdote views. Connected Prep Studio supports networking and industry/clinical résumé drafting. Deep reflection is optional. Networking context suggests exact saved details locally; manual changes remain under the user's control until explicit refresh. All AI wording still needs review.

Latest runtime before tonight's rollback drill: `fb7433062da77b6bf89a86c3ce4718d3eb80d50f` on https://jd3547-ai-coach.onrender.com/. Automatic deployments remain off. Meaningful pushes occurred December 1 (`42246f1`), December 5 (`a9815f4`), and December 6 (feature and repair commits).

## Direction and learning

Jason wanted the overall career story first, with different emphases for clinical, medtech, and business conversations. The same experience can support several uses. His feedback led to optional deep reflection, a connected map and preparation view, and automatic detail suggestions that remain editable. The main product risk is still whether this is more useful than competent ordinary prompting; no comparative result is claimed.

## Failures and limits

- PDF indexing compatibility and unsupported numeric extraction wording required targeted recovery paths. Exact source excerpts still require explicit review; forged quotations remain rejected.
- Temporary server memory means host sleep, restart, rollback, and expired sessions can lose progress. Back up through JSON export and restore afterward. Accounts, a database, and automatic saving are not implemented.
- A live networking draft contained a subjective interpretation that was removed in review. Source matches establish provenance, not complete semantic accuracy.
- Browser download automation has sometimes stalled. The December 6 map release has a verified exact export/restore round-trip; the later suggestion release does not claim a new successful export comparison.

## Verification

See dated reports in `career-canvas-dec4.md`, `resume-import-dec6.md`, `resume-crafting-dec6.md`, `career-map-redesign-dec6.md`, and `networking-suggestions-dec6.md`. Focused backend, privacy, source preservation, and fictional UI checks passed. No new broad model evaluation was run for the redesign. The frozen Build 4 scorecard remains historical evidence.

PostHog received live `studio_progress` events during the December 5 builder check. A fresh independent unassisted walkthrough of the latest flow is still unverified.

## Launch operations

Private keys remain server-side; configured spend cap is $100 monthly. Render provides build and runtime logs. The product page is static GitHub Pages; the app is Python/Flask on a free Render instance. Preserve private guides, résumé documents, exports, and personal screenshots outside the public repository.

Timed rollback passed December 6 at about 10:46 PM New York time. Rolled back from `fb7433062da77b6bf89a86c3ce4718d3eb80d50f` to `234aa758e0a602a3859094c6f60589348dab1fcf`, Render deployment `dep-dcb2o4vlk1mc73c3ve9g`. Confirmation was at 03:46:27.816 UTC December 7; health, config, and root all returned HTTP 200 by 03:47:25.928 UTC. End-to-end confirmation-to-verification time was **58.1 seconds**, below two minutes; Render's deployment duration was **20.8 seconds**. No paid model call was made.

Restored the latest runtime `fb7433062da77b6bf89a86c3ce4718d3eb80d50f` through Render deployment `dep-dcb2ou8jo6nc73d71r2g`, starting December 6 at 10:48:09 PM New York time and succeeding in 15.9 seconds. Restored the private pre-drill library; a fresh browser export matched the full original parsed JSON exactly, including 24 experiences, core narrative, two origins, one anecdote, and two networking briefs. Networking form text was separately preserved. Public evidence: `docs/assets/build5-launch-check.json`.

A fresh read-only scan at December 6, 10:46 PM New York time checked 82 tracked files, 265 reachable historical Git blobs, and seven live public resources for provider/private-key patterns and the exact local app key. No matches were found; `.env` was untracked and every live resource returned HTTP 200. This is a bounded scan, not proof that every possible secret is absent. It made no model calls or quota probes.

## Time and costs

Jason reported approximately **4 hours** of personal work for December 1–6. At December 6, 10:45 PM New York time, OpenRouter's current-key API returned December usage of **$0.297126**, about **$0.30 through December 6**, and cumulative usage of **$0.741558**. These counters include all use on this key, including testing; they are not a measured per-user cost. The cap is **$100, resetting monthly**, with $99.702874 remaining at that reading. Reading the counter made no paid model call. Render uses its free tier; coding-agent subscriptions are separate.

## Remaining hand-in work

The final demo is recorded and added to the Product Page. Build 5 submission remains pending until the Product Page and video are live; hand-in is due December 7 at noon. Do not claim an outside-user test or comparison with ordinary prompting without evidence.


## December 7 final demo

Jason selected `ATLAS FINAL DEMO.mov` for submission. The published copy is `docs/assets/career-atlas-final-demo.mp4`: 146.083 seconds (2:26), 1920 × 1044, H.264 video and AAC audio, with fast-start playback. Conversion preserves the selected recording’s content and timing; no trimming or speed changes. The original MOV remains in Downloads. The recording is longer than the assignment’s requested two minutes.

The Product Page includes the video player, direct video link, live app link, and existing evaluation scorecard. Its PRD and Build 5 log now reflect the December 7 audience-lens highlights at deployed revision `47480227f357ab65f62c90badc27e9cfd5652ae1`; see `networking-resume-highlights-dec7.md` for the checks. The December 6 rollback and cost readings remain separately dated. An independent unassisted walkthrough of the current flow remains unverified.
