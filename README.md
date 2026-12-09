# @naradice/inbox

Shared rules for a human inbox — questions and tasks that AI threads leave for a person, the person's answers, and their delivery back to the thread.

Used by [Grimoire](https://github.com/Naradice/Grimoire) (Obsidian plugin) and wordstation (inbox server), so both follow one set of rules.

## Scope

Pure TypeScript (strict, ESM). No storage, HTTP, SSE, SQLite, Node APIs (`node:*`, `Buffer`) or Obsidian. Time and random bytes are passed in by the caller. The only dependency is `zod` 4 as a peer.

| In | Out |
|---|---|
| Types: item, answer, delivery (ISO times, ULIDs, `null` for none) | Storage, HTTP, SSE, auth, tokens |
| Two layers of limits: storage (`CreateItemInputSchema`, outer) and `ask_human` (`validateAskHumanArgs`, inner) | Message text sent to a thread |
| Transitions (`answerItem`, `withdrawItem`, `orphanItem`, `addClarification`, delivery steps) | Migration tools |
| Retry rules (`decideAfterFailure`: 10s → 30s → 2m → 10m, 5 attempts) | approval / relay / danger level / stale |
| Held answers sent together (`heldToReleaseAfterClose`) | |
| Registration plan (`planRegistration`: duplicates, limits) | |
| Converters: Grimoire file ↔ common ↔ wordstation | |

## Install

Not published to npm. Install from git, pinned to a tag or a commit:

```sh
npm install github:Naradice/inbox#v0.1.1
npm install zod@^4.6.7   # peer
```

`dist/` is not committed. npm runs the `prepare` script (`tsc`) when it installs a git dependency, so the build happens on install; npm installs this package's dev dependencies for that step by itself.

## Use

```ts
import { planRegistration, answerItem, beginDelivery, finishDelivery, createUlid } from '@naradice/inbox';

const plan = planRegistration({
  args: { kind: 'decision', question: 'Which plan?', options: [{ label: 'A' }, { label: 'B' }] },
  source: { system: 'grimoire', key, ref: { conversationId }, displayName: 'Thread', parentRef: null },
  deliverTo: { mode: 'adapter', adapter: 'grimoire', target: { conversationId }, idempotencyGuarantee: 'guaranteed' },
  existing, now: new Date().toISOString(), today: '2026-12-09',
  newId: () => createUlid(Date.now(), n => crypto.getRandomValues(new Uint8Array(n))),
});
// plan.kind: 'create' | 'duplicate' | 'refuse'
```

Every transition takes a record and the time and returns `{ ok: true, value }` or `{ ok: false, reason, message }`. Nothing is written; the caller stores the result.

Grimoire keeps its file format and converts at the edge: `decodeGrimoireFile` / `toGrimoireFileItem`. Wordstation: `fromWordstation` / `toWordstationCreateItem`.

- The file has no retry plan, so reading a `failed` delivery works it out again with `decideAfterFailure` from `attempts`, the error code and `lastAttemptAt`. Unlike Grimoire today, which sends failed answers again on the next start, an old `lastAttemptAt` makes the delivery due at once (`isRetryDue`) right after reading, unless it waits for a person (5 attempts or a person code):
  - A `failed` delivery with `attempts` 5 or more waits for a person after reading (wordstation's rule).
  - A `failed` delivery with `provider-off` (`provider_disabled`) waits for a person: they turn the provider on in settings, then press "retry".
  - Difference from Grimoire today: Grimoire sends every failed answer again on each start. With this module it does not: what waits for a person is shown to the person instead of being sent again.
- Reading never throws. `attempts` must be a whole number, 0 or more; a time that is no date, or a retry time that would be no date (an attempt at the last date), is `corrupt`; anything unexpected while reading is `corrupt` too.
- A file read and written back (`decodeGrimoireFile` → `toGrimoireFileItem`) is the same item, but not always the same bytes. These are lost or changed on the way:
  - `options: []` and `links: []` are left out (an empty list is written as no field).
  - `origin.projectId: ''`, `answer.optionId: ''` and `answer.text: ''` are left out (an empty string is read as none).
  - `delivery.held` on a delivery that is not `pending` is left out (only a pending delivery is held).
  - A link `a.md#` (empty heading) is written as `a.md`; a link with no file (`#only`) is dropped.
  - An old sentence in `lastError` (Grimoire before codes) is written back as its code (`closed`, `not-taken`, ...). Text that is no code and no known sentence is kept as it is, including names like `constructor` or `__proto__`.
- Stage 3 (Grimoire on this module): the envelope stays Grimoire's `VersionedRepository`; only the payload is read with `decodeGrimoireFileItem` instead of Grimoire's own reader.

## Develop

```sh
npm ci
npm run check    # lint + typecheck + test
npm run build
```

Tests use [Vitest](https://vitest.dev/) 5: ESM and TypeScript without extra setup, and wordstation already uses Vitest (3).

The contract tests (`test/contract/`) fix the rules that differed between Grimoire and wordstation; `CONTRACT.md` lists them.

## Versions

Tags `vX.Y.Z` on `main`; see `CHANGELOG.md`. While `0.x`, a minor version may break.

## License

MIT
