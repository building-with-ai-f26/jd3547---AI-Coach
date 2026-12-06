# Résumé crafting — December 6, 2026

Implemented industry/medtech and residency/clinical résumé drafting in the current source. The user selects saved experiences and optional target context, requests one bounded AI draft, edits/reviews it, and keeps a version. Kept versions have plain-text download and a separate print/PDF view. The original canvas, résumé-view comparison, and networking workflow remain available.

Clinical drafting preserves expected versus completed degrees, student versus physician responsibilities, research contribution, and publication status. It is an editable CV draft, not an ERAS application. Target context and the kept career narrative are framing, not evidence. Exact quotation and number checks do not establish semantic correctness; the user still needs to review the document.

Saved résumés participate in studio export/restore and source-change invalidation. Pending versions remain excluded. Print and download are session-owned and require kept status; print escapes text and loads no analytics. The existing request limits apply, and no dependency, database, new provider, secret, or spending-cap change was introduced.

Verification:

- 40 focused backend/studio/networking checks passed, including ten new résumé tests.
- Three new route/export checks passed: session ownership and pending/stale blocking, escaped print output with no analytics, and the 9,000-character Unicode review bound.
- Five analytics/privacy checks and thirteen JavaScript analytics checks passed. Studio/print/analytics JavaScript syntax parsed successfully.
- The user's existing private backup validated with all 24 experiences and both networking briefs intact. No private input, backup, or screenshot was committed.
- Local browser: explicitly selected both fictional experiences; drafted and kept industry and clinical versions; both appeared in saved versions. Clinical sample correctly kept unrelated work under service/other experience rather than inventing clinical training. The print route opened with the expected document and Save PDF instructions.
- The browser download automation stalled and reset its control session. File delivery through that automation is not claimed; the HTTP download behavior passed the route checks. No live model request, actual PDF save, external user test, or fresh mobile-width check was performed.

Status: local implementation and preview only. Not pushed or deployed; the public app remains on its prior verified release. Existing unrelated Product Page / Build 3 evidence edits were left untouched.
