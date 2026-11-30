import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consumerFieldsChanged, missingIntents, parseIntent } from '../scripts/check-intents.ts';

test('parseIntent gives the packages of the front matter of an intent', () => {
  const text = '---\n"@compatgate/core-js": patch\n\'other\': none\n---\n\nUpdates core-js-compat.\n';
  assert.deepEqual(parseIntent(text), ['@compatgate/core-js', 'other']);
  assert.deepEqual(parseIntent('No front matter.\n'), []);
});

test('consumerFieldsChanged sees the fields that reach a project, not the ones of the repository', () => {
  const base = { name: 'a', version: '1.0.0', dependencies: { x: '^1.0.0' }, devDependencies: { t: '^5.0.0' } };
  assert.equal(
    consumerFieldsChanged(base, { ...base, devDependencies: { t: '^6.0.0' }, scripts: { b: 'tsc' } }),
    false,
  );
  assert.equal(consumerFieldsChanged(base, { ...base, version: '1.0.1' }), false);
  assert.equal(consumerFieldsChanged(base, { ...base, dependencies: { x: '^2.0.0' } }), true);
  assert.equal(consumerFieldsChanged(base, { ...base, exports: './index.js' }), true);
  // A package without a manifest in the base is new.
  assert.equal(consumerFieldsChanged(undefined, base), true);
});

test('missingIntents names the changed packages that neither an intent nor a new version covers', () => {
  assert.deepEqual(
    missingIntents({
      changed: ['@c/b', '@c/a', '@c/v', '@c/i'],
      intents: new Set(['@c/i', '@c/other']),
      versioned: new Set(['@c/v']),
    }),
    ['@c/a', '@c/b'],
  );
  assert.deepEqual(missingIntents({ changed: [], intents: new Set(), versioned: new Set() }), []);
});
