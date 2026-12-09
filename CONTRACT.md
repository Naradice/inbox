# Contract

The rules that differed between Grimoire (G) and wordstation (W) before this module, which side the shared rule follows, and the test that fixes it. Numbers are the rows of the comparison list made before the split (50 rows; these are the 27 that differed in content).

| # | Rule | Follows | Test |
|---|---|---|---|
| 4 | New ids are ULIDs; existing ids are kept | W (G ids kept) | `test/contract/shape.test.ts` |
| 5 | Times are ISO 8601 UTC strings | W | shape |
| 6 | `ask_human` assigns option ids `a`, `b`, …; a writer may give its own, unique, 1–100 chars | both | shape |
| 8 | Links are structured (`url` / `obsidian-note`); vault paths convert | W | shape |
| 10 | `source` and `deliverTo` are separate | W | shape |
| 11 | `revision` on the item, +1 on every change | W | shape |
| 15 | A record holds the latest answer | common minimum | shape |
| 16 | A record holds the latest delivery, with trigger and retry policy | common minimum | shape |
| 21 | Answering makes a pending delivery (held if the caller holds) only when there is a target | both | `test/contract/transitions.test.ts` |
| 24 | Thread gone: an answered item stays answered, its delivery is skipped | G | transitions |
| 30 | question: ask 1–300 trimmed; storage 1–4000 | two layers | `test/contract/validation.test.ts` |
| 31 | detail: ask ≤ 2000; storage ≤ 32000 | two layers | validation |
| 32 | title: ask shortens to 80 with `…`; storage ≤ 120 | two layers | validation |
| 33 | options: ask 2–6 for a decision (or 0 with written answers), none on a task; storage 0–20 | two layers | validation |
| 34 | option label/description: ask 80/300; storage 300/1000 | two layers | validation |
| 35 | recommended: ask at most one; storage no limit | two layers | validation |
| 36 | links: ask ≤ 8 vault paths; storage ≤ 20, URLs | two layers | validation |
| 37 | due: a real date at both layers; past refused only when asking | G | validation |
| 38 | written answers allowed by default on a task too | W | validation |
| 40 | answer: white space is no text; no text without `allowFreeform` on a decision (even with an option); a task is done with nothing | G | validation |
| 40 | answer: a task refuses a chosen option, even if it has options (a task is not chosen) | G | validation |
| 42 | an attempt begins only from pending; failed goes back to pending first | W | transitions |
| 43 | delivered is reported from delivering; evidence at the target settles any unfinished delivery | W + G | transitions |
| 44 | retry: auto backs off 10s/30s/2m/10m, waits for a person at 5 attempts or a person code; manual_only always waits | W | transitions |
| 44 | a failed delivery read from a Grimoire file gets its retry plan again from `attempts`, code and `lastAttemptAt` | W | transitions |
| 45 | an attempt cut off: auto → pending; manual_only → failed, waits for a person | W | transitions |
| 46 | held answers go together when the thread's last open item closes | G | transitions |
| 47 | the delivery key is the delivery id, else the item id (message text is the caller's) | both | shape |
| 48 | the same question from the same thread while open returns the open item; source key `grimoire:<conv>:<sha256 16>` | G | transitions |
