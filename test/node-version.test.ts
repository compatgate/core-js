import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file: string): string => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const major = (version: string): string | undefined => /(\d+)/.exec(version)?.[1];

// The types describe the Node that runs the repository: with newer ones, TypeScript lets the code call an API that
// this Node lacks. Dependabot leaves the major of @types/node alone, so a move of `.nvmrc` raises it by hand.
test('the major of @types/node is the major of the Node of .nvmrc', () => {
  const manifest = JSON.parse(read('package.json')) as { devDependencies: Record<string, string> };
  assert.equal(major(manifest.devDependencies['@types/node']!), major(read('.nvmrc')));
});
