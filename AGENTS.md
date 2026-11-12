# AGENTS.md

Guidance for AI agents and people who change `@compatgate/core-js`. This file has the rules that the code does not show.

## What it is

`@compatgate/core-js` answers one question: which core-js modules polyfill a browser feature (an id of
`@mdn/browser-compat-data`), and what do they need. A generator reads the installed `core-js` sources and writes
`table.json`. The package reads that table and asks `compat()` of `core-js-compat` which modules the targets need.

## Commands

```sh
pnpm install
pnpm run check            # format, lint, tests, types (the generator check joins in the task that adds the generator)
pnpm test                 # node --test; Node 24 runs the TypeScript files as they are
node --test test/load.test.ts   # one file
pnpm generate             # writes table.json and report.json (not yet present)
```

## Where to start

| Path                 | What                                                                     |
| -------------------- | ------------------------------------------------------------------------ |
| `generator/types.ts` | `Triple`, `CoreJs`, `Entry`, `FeatureRow`, `Table`, `GenerationError`    |
| `generator/load.ts`  | `loadCoreJs`: versions, modules of `data.json`, entry points             |
| `generator/*.ts`     | Steps of the generator: definitions, comments, ids, dependencies, report |
| `src`                | The published package: reads `table.json`, answers `resolvePolyfills`    |
| `test/fixture.ts`    | `coreJsFixture`: a temporary directory with `modules/` and `internals/`  |

## Code

- Repository text is English: code, comments, docs, commit messages (Conventional Commits).
- A comment says why, not what the next lines do. It gives the reason itself: no other project as the example
  ("as X does"). A comparison with other projects belongs in the commit message.
- Docs and comments use plain English: one idea per sentence, present tense, one term for one thing.
- TypeScript is ESM with `erasableSyntaxOnly`: no enums, no parameter properties, imports with the `.ts` extension.
- Code that walks an AST or a graph of `require` calls uses a loop with a stack, not unbounded recursion.
- `core-js` and `core-js-compat` have one exact version; `@mdn/browser-compat-data` is exact too.
- Modules `esnext.*` take no part in the generation or in the answers.

## Tests

- Write the test first and watch it fail.
- Tests that need core-js files build them with `coreJsFixture` in a temporary directory; do not read the installed
  `core-js` unless the test checks the real data.

## Generated files

Do not edit `table.json` and `report.json` by hand: they come from `pnpm generate` only.

## Releases

- Only `release.yml` publishes, through npm trusted publishing (OIDC) with provenance. `prepublishOnly` stops a publish
  from a machine.
- Creating the GitHub repository, the npm trusted publisher and the `npm` environment are steps of the owner.

## Before you finish

- `pnpm run check` passes.
