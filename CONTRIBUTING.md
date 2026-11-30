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

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).
- `main` takes changes through pull requests only: the check CI result must pass, and commits must be signed.
- A release publishes the version of `package.json` in `main` through the workflow Release, after the owner approves
  the environment `npm`.
