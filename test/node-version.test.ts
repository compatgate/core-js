import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file: string): string => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const major = (version: string): number => Number(/(\d+)/.exec(version)?.[1]);
const manifest = JSON.parse(read('package.json')) as {
  engines: { node: string };
  devDependencies: Record<string, string>;
};

// The types describe the lowest Node that a project runs the package on, from `engines`; the Node of `.nvmrc` runs
// only the repository. With newer types, TypeScript lets the code call an API that this Node lacks. Dependabot leaves
// the major of @types/node alone, so a move of `engines` raises it by hand.
test('the major of @types/node is the lowest major of engines.node', () => {
  assert.equal(major(manifest.devDependencies['@types/node']!), major(manifest.engines.node));
});

// The release publishes with the npm of this Node. Trusted publishing needs npm 11.5.1, which Node 24 ships first:
// npm 10 sends no OIDC token, and the registry answers the publish with 404.
test('the Node of .nvmrc ships an npm with trusted publishing', () => {
  assert.ok(major(read('.nvmrc')) >= 24, `.nvmrc names Node ${read('.nvmrc').trim()}, whose npm cannot publish`);
});
