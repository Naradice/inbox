# Changelog

All notable changes are listed here. Versions follow [SemVer](https://semver.org/); while `0.x`, a minor version may break.

## 0.1.1 — unreleased

- Fix: error text that is the name of something every object has (`constructor`, `toString`, `valueOf`, `hasOwnProperty`, `__proto__`) is plain text again. Before, `errorFromGrimoire` / `errorToGrimoire` / `grimoireErrorCode` looked it up in a plain object and got a function or an object back, so a Grimoire `lastError` like `constructor` was decoded to a non-string code and written back as a non-string (Grimoire then threw on `lastError.startsWith`). The lookups now use `Map`.
- Reading a Grimoire file: the last net's `corrupt` message names the error it caught (`The inbox record could not be read. (TypeError: ...)`).
- Reading a Grimoire file: a link with no file (`#only`) is dropped instead of being turned into `obsidian://open?file=&heading=only` (Grimoire refuses `#only`).
- Docs: `decideAfterFailure` throws a `RangeError` when `now` is not a time; README lists what a Grimoire file round trip does not keep.

## 0.1.0 — unreleased

- First version: common types, two layers of limits (storage / `ask_human`), transitions (answer, withdraw, orphan, clarify, delivery begin/finish/fail/retry/skip/recover), held answers, registration plan, Grimoire file ↔ common ↔ wordstation converters.
- Reading a Grimoire file: a `failed` delivery gets `waitsForPerson` / `nextRetryAt` from `decideAfterFailure`; a time that is no date is `corrupt`, not a throw.
- Reading a Grimoire file never throws: `attempts` that is not a whole number 0 or more, or a retry time that is no date, is `corrupt`; an unexpected error while decoding is `corrupt` too. `decideAfterFailure` never picks a missing backoff step (`autoRetryDelaySeconds`, `nextAutoRetryMs`).
- A `failed` delivery read from a Grimoire file waits for a person after 5 attempts or with `provider-off`; unlike Grimoire today, it is not sent again on each start.
- A task refuses an answer with a chosen option.
- Contract tests for the 27 rules that differed between Grimoire and wordstation (`CONTRACT.md`).
