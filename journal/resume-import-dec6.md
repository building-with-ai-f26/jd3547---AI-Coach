# Résumé import recovery — December 6, 2026

The deployed studio rejected an entire résumé import when an experience title or summary contained a numeric token missing from its exact supporting quotation. The failed response was not retained, so the specific cause could be an omitted date, different numeric formatting, or an unsupported claim; it is not known which occurred.

The studio now opts into a narrow recovery after schema and exact same-page quote validation. Both generated title and summary are discarded for the affected card. The replacement is a generic review title and a bounded, exact source excerpt, with the original quotation retained. The UI marks it for review, leaves its checkbox off, opens the source, and explains any excerpt truncation. Other valid cards remain available. No second provider request is made; malformed or invented quotations still fail. The older quick exercise keeps strict validation.

Verification: reproduced the exact HTTP 502 before the fix with a generated fictional PDF. After the fix, 38 coach tests, 3 import integration tests, 18 studio/route tests, and 12 networking tests passed. Checks cover source-only recovery, exclusion before explicit review/export, unchanged good entries, rejected forged quotes, truncation, duplicate handling, and one provider call. JavaScript syntax passed. A local browser test used the real PDF parser and a fictional provider response to force the mismatch; the recovered entry was unchecked, its full quote open, and both entries saved after explicit selection and renaming. No personal résumé or live model request was used in these checks.

Deployment pending. This is targeted import verification, not a new model-quality evaluation or full security audit.
