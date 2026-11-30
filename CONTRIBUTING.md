# Contributing

## Setup

- Node.js of `.nvmrc`: the repository runs its TypeScript files as they are, which needs type stripping.
- pnpm 12: `devEngines.packageManager` names it, and pnpm downloads the locked version when another one runs. npm and
  npx refuse to run in the repository.

```sh
pnpm install
pnpm run check
```

`pnpm run check` runs what CI runs on every change: the check of the generated files, the format, the linter, the
tests and the type check. `pnpm build` and `node scripts/smoke.ts` then install the packed package into an empty
project and call it, as CI does.

## Generated files

`table.json` and `report.json` come from the installed core-js and `@mdn/browser-compat-data`. After a change of the
generator or of these packages, run `pnpm generate` and commit the result. The workflow Update does this every day
and opens a draft PR with the new rows, warnings and discrepancies in its description.

When the generation fails, it lists every problem at once. Each one names its fix: a change of the parser in
`generator/`, or an entry with a reason in `generator/lists.ts`.

## Changes

- A change that reaches the package records a change intent: run `pnpm change`, pick the bump, and commit the file
  in `.changeset/` with the change. For a change of the package that needs no release, record the bump `none`. The
  check Change intents of CI fails a PR that changes the package without one; tests, CI, scripts, the generator and
  `devDependencies` do not count. The daily update records its own intent.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).
- `main` takes changes through pull requests only: the check CI result must pass, and commits must be signed.

## Dependencies

Dependabot updates the actions and the development tools once a week; the workflow Update follows the data packages.
A release waits before Dependabot offers it: 3 days for a patch, 7 for a minor, 30 for a major. pnpm refuses a
release younger than a day and, through `trustPolicy`, a release that proves its origin less than the ones before it;
CI checks the registry signatures of every package. A PR of Dependabot merges by itself when CI passes and every
update in it is a patch or a minor of a stable version, with the same maintainers, outside the production
dependencies. Majors, versions 0.x, prereleases and production dependencies wait for the owner.

## Releases

The workflow Release turns the pending intents into the PR "chore: version package": the new version in
`package.json` and its section in `CHANGELOG.md`. Merging that PR publishes the version to npm, after the owner
approves the environment `npm`, and creates the GitHub Release from the section of the changelog.
