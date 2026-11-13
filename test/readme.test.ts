// The README is the reference on npm: this test runs its example against the code, so that the documented output stays
// true.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolvePolyfills } from '../src/index.ts';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('the example of the README prints what the README says', () => {
  const block = /```ts\n([\s\S]*?)\n```/.exec(readme)?.[1];
  assert.ok(block, 'the README has a ts example');

  // The import line is replaced by the code under test; the rest runs as written.
  const code = block.replace(/^import .*$/m, '');
  const printed: unknown[] = [];
  new Function('resolvePolyfills', 'console', code)(resolvePolyfills, { log: (value: unknown) => printed.push(value) });

  // Each `console.log(...)` line is followed by the output in a `// ...` comment.
  const documented = [...block.matchAll(/^console\.log\(.*\);\n\/\/ (.*)$/gm)].map(match =>
    new Function(`return ${match[1]}`)(),
  );
  assert.equal(documented.length, 2);
  assert.deepEqual(printed, documented);
});

test('the README names every status of a result', () => {
  for (const status of ['polyfill', 'native', 'none']) {
    assert.match(readme, new RegExp(`\\| \`${status}\``));
  }
});
