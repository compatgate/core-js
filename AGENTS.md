# AGENTS.md

Guidance for AI agents and people who change `@compatgate/core-js`. This file has the rules that the code does not show.

## What it is

`@compatgate/core-js` answers one question: which core-js modules polyfill a browser feature (an id of
`@mdn/browser-compat-data`), and what do they need. A generator reads the installed `core-js` sources and writes
`table.json`. The package reads that table and asks `compat()` of `core-js-compat` which modules the targets need.

## Commands

```sh
pnpm install
pnpm run check            # generator check, format, lint, tests, types
pnpm test                 # node --test; Node 24 runs the TypeScript files as they are
node --test test/load.test.ts   # one file
pnpm generate             # writes table.json and report.json
```

## Where to start

| Path                 | What                                                                            |
| -------------------- | ------------------------------------------------------------------------------- |
| `generator/types.ts` | `Triple`, `CoreJs`, `Entry`, `GenerationError`                                  |
| `src/table.ts`       | `FeatureRow` and `Table`: the shape of `table.json`, which the generator writes |
| `generator/load.ts`  | `loadCoreJs`: versions, modules of `data.json`, entry points                    |
| `generator/lists.ts` | Manual decisions of the generator; each entry has a reason and fails when stale |
| `generator/*.ts`     | Steps of the generator: definitions, comments, ids, dependencies, report        |
| `src`                | The published package: reads `table.json`, answers `resolvePolyfills`           |
| `test/fixture.ts`    | `coreJsFixture`: a temporary directory with `modules/` and `internals/`         |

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

Do not edit `table.json` and `report.json` by hand: they come from `pnpm generate` only. `report.json` keeps the
version discrepancies and the warnings of the dependency rule, so that the daily update can show the new ones.

## Releases

- Only `release.yml` publishes, through npm trusted publishing (OIDC) with provenance. `prepublishOnly` stops a publish
  from a machine.
- A push to `main` runs `release.yml`: it publishes when the `version` of `package.json` is not on npm, then tags
  `v<version>` and creates the GitHub Release. Do not bump `version` by hand: `update.yml` raises the patch in its PR.
- Creating the GitHub repository, the npm trusted publisher and the `npm` environment are steps of the owner.

## Daily update

- `update.yml` runs `scripts/update.ts` once a day and opens or refreshes the draft PR `update/dependencies`.
  A PR of `GITHUB_TOKEN` starts no CI: mark it ready for review to run the checks. The PR is a draft only when
  created, so a ready PR stays ready.
- The job `update` runs new third-party code and has no write rights. The job `pr` has them, runs no repository or
  dependency code, and takes the changed files from an artifact.
- The script raises the patch only when the install, the generator and the tests passed and `table.json` or
  `dependencies` changed. A change of `devDependencies` alone releases nothing. A red PR has no bump, so its merge
  cannot release a new `core-js-compat` with the old table.
- The PR description lists the changed rows of the table, the new warnings of the dependency rule and the new version
  discrepancies. `table.json` is collapsed in the diff, and the warnings do not fail the generator: read them there.
- A fix for a failing update lands on `main` in a separate PR. Each run rebuilds the branch `update/dependencies` from
  `main` and force-pushes it, so a commit pushed to that branch is lost.
- The script installs, for each package, the newest stable version that is older than `minimumReleaseAge` of
  `pnpm-workspace.yaml`. pnpm refuses a younger version, so a newer one would fail the job every day.
- A failed generator or test does not stop the script: the failure text goes into the PR description for a decision.
- `@compatgate/core` reads its own snapshot of BCD, which can lag behind the BCD of this repository. When the update
  moves BCD ahead, `test/compatgate.test.ts` can fail on new ids until `@compatgate/core` releases a newer snapshot.
  Wait for that release; do not add exceptions for ids that the detector will know soon.

## CI

- Actions are pinned by commit SHA with the version in a comment. Every checkout sets `persist-credentials: false`.
  A value of `${{ }}` reaches a `run` script through `env`, never inline. Every job has `timeout-minutes` and the
  smallest `permissions`.
- The repository runs `.ts` files as they are, so workflows take Node from `.nvmrc` (24). `engines` stays
  `>=22.12.0`: it describes the built `dist` that consumers run.
- A change of the workflows passes `actionlint` and `zizmor .github`.
- CI packs the built package, installs the tarball into a temporary directory and calls `resolvePolyfills` from it
  (`scripts/smoke.ts`). The check catches a file that `files` of `package.json` leaves out.

## Before you finish

- `pnpm run check` passes.
