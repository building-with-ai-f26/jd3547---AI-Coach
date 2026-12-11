# Career Atlas Sponsor Memo

**Jason Daniels | December 8, 2026**

**Product:** [Career Atlas](https://jd3547-ai-coach.onrender.com/) · [Product Page](https://building-with-ai-f26.github.io/jd3547---AI-Coach/)

## 1. Executive Call: SUNSET

I recommend sunsetting the public product and keeping the work for possible personal use. Career Atlas helps connect experiences into a core career story and adapt them for different audiences. It addresses my difficulty explaining the connection between medicine, research, business, and technology, but maintaining the app and curating its content currently outweigh the benefit. I have not yet used it for a real event or application.

## 2. Real Usage & Evidence

A reviewer reported fragmented navigation and unclear next steps, which prompted the career map and prep studio redesign. Through December 8, PostHog recorded **52 public-app pageviews, 12 live draft requests, and four draft review decisions**. These include development/demo traffic; requests are attempts, and reviews include keeping or dismissing a draft. Temporary anonymous IDs prevent reliable visitor counts, and end-to-end completion was not measured. Replay checks confirmed masking of personal text, not independent evidence of usefulness. Repeat use and an advantage over ordinary AI prompting remain unproven.

## 3. Total Cost of Ownership & Unit Economics

| Category | Recorded cost |
| :--- | :--- |
| Coding agents / build tokens | Paid personal ChatGPT and Claude accounts; project allocation and token totals untracked |
| Runtime API | **$10 credits purchased; $1.17 consumed** on the app key as of December 8, including tests |
| Hosting | **$0/month** on current Render and GitHub Pages plans |
| Personal builder time | **Approximately 17 hours** |
| Known incremental cash outlay | **$10 + 17 hours**, excluding an unallocated share of subscriptions |

The $1.17 is consumption from the prepaid credits, not an additional charge. Cost per completed task is unmeasured because completion and spending were not linked.

## 4. What Broke and How I Recovered

Résumé imports failed on PDF compatibility and strict extraction checks; parser fixes and source-text fallback restored a reviewable import path. AI drafts sometimes added unsupported framing, so review and editing remain necessary. Peer feedback exposed navigation problems that technical tests missed. Temporary libraries can disappear on server restarts; export/restore is the current workaround. A rollback drill restored service in about 58 seconds, followed by a successful backup restore.

## 5. Risks & Next 30 Days

After grading, my proposed plan is to archive the code, demo, evaluations, and private data backups, then retire public AI access. Accuracy, data persistence, and ongoing maintenance remain the main risks. I may explore a personal workflow with code in GitHub and private notes in Obsidian, starting with one real networking or application need. My main lessons were to articulate goals clearly, test navigation with people, and design persistence and measurement earlier.
