# Career map and Prep Studio — December 6

Implemented the approved sapphire/coral visual direction in the existing story studio. The home view shows a layered career map and central core narrative. Separate views retain the full narrative, every experience, origin stories, and anecdotes. Networking and résumé preparation can remain open beside the library on desktop and stack on smaller screens.

The map previews up to six experiences, with an explicit link to the complete library. Audience lenses highlight existing words without changing selections or facts. Kept stories can be brought into networking prep as references; only their currently matching source quotations are added to the existing evidence selection, within its limits. Needs-review stories remain visible with their prior status and are not silently approved.

No backend, provider, dependency, schema, or persistence changes. Existing IDs, source evidence, review controls, saved networking briefs, résumé versions, and export/restore format remain intact. Session data is still temporary: export a library to keep it across expiration or restart.

Validation:
- 48 focused existing Python checks passed across studio lifecycle/routes, networking/import, résumé exports, and analytics privacy; no paid provider calls.
- Old-format private backup restored and re-exported exactly after adding its missing empty résumé collection. A fictional all-artifact backup, including both résumé profiles, also round-tripped exactly.
- Browser checks with fictional data: narrative review, origin review, bringing a story and its sources into networking, networking review/keep, résumé review/keep and reload, full-library navigation, and pending review access from another library view.
- Verified selection limits and that audience filters do not alter choices; fixed inspector checkbox and résumé-map highlight refresh issues.
- Verified desktop split layout, 390px stacked layout, no horizontal overflow, and no map overlap. No browser console errors observed. JavaScript syntax, template IDs, and diff formatting checked.

Before deployment the open live session had already expired. Its still-visible content was captured privately outside this repository and checked against the available private backup. No private exports, user documents, or screenshots are included in this commit.

Deployment and restoration verification will be recorded after the live release completes.
