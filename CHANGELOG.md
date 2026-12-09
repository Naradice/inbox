# Changelog

All notable changes are listed here. Versions follow [SemVer](https://semver.org/); while `0.x`, a minor version may break.

## 0.1.0 — unreleased

- First version: common types, two layers of limits (storage / `ask_human`), transitions (answer, withdraw, orphan, clarify, delivery begin/finish/fail/retry/skip/recover), held answers, registration plan, Grimoire file ↔ common ↔ wordstation converters.
- Reading a Grimoire file: a `failed` delivery gets `waitsForPerson` / `nextRetryAt` from `decideAfterFailure`; a time that is no date is `corrupt`, not a throw.
- A task refuses an answer with a chosen option.
- Contract tests for the 27 rules that differed between Grimoire and wordstation (`CONTRACT.md`).
