import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Discrepancy } from '../generator/report.ts';
import { newDiscrepancies, newestMatured, prBody, readMinimumReleaseAge } from '../scripts/update.ts';

const a: Discrepancy = { feature: 'api.A', module: 'web.a', browser: 'chrome', coreJs: '90', bcd: '91' };
const b: Discrepancy = { feature: 'api.B', module: 'web.b', browser: 'safari', coreJs: '15', bcd: '16' };

test('newDiscrepancies keeps only added entries', () => {
  assert.deepEqual(newDiscrepancies([a], [{ ...a }, b]), [b]);
  assert.deepEqual(newDiscrepancies([a, b], [a]), []);
});

test('prBody names updates, new discrepancies and the failure', () => {
  const body = prBody({
    updates: [{ name: 'core-js-compat', from: '3.51.0', to: '3.52.0' }],
    added: [b],
    failure: 'pnpm test failed: boom',
  });
  assert.match(body, /core-js-compat/);
  assert.match(body, /3\.51\.0/);
  assert.match(body, /3\.52\.0/);
  assert.match(body, /safari/);
  assert.match(body, /api\.B/);
  assert.match(body, /pnpm test failed: boom/);
});

test('prBody without a failure and discrepancies says so', () => {
  const body = prBody({ updates: [{ name: 'core-js', from: '1.0.0', to: '1.0.1' }], added: [] });
  assert.doesNotMatch(body, /failed/i);
  assert.match(body, /No new discrepancies/);
});

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-11-13T12:00:00Z');
const time = {
  created: '2026-01-01T00:00:00Z',
  modified: '2026-11-12T00:00:00Z',
  '8.1.7': '2026-10-22T13:21:47Z',
  '8.1.8': '2026-11-02T14:21:45Z',
  '8.1.9': '2026-11-12T14:13:18Z',
  '9.0.0-beta.1': '2026-10-01T00:00:00Z',
};

test('newestMatured skips a version younger than the release age', () => {
  assert.equal(newestMatured(time, now, 1440), '8.1.8');
  assert.equal(newestMatured(time, now + DAY, 1440), '8.1.9');
});

test('newestMatured ignores prereleases and the created and modified keys', () => {
  assert.equal(newestMatured(time, now, 0), '8.1.9');
  assert.equal(newestMatured({ created: time.created, '1.0.0-rc.1': time['8.1.7'] }, now, 0), undefined);
});

test('newestMatured compares versions as numbers', () => {
  const t = { '3.9.0': '2026-01-01T00:00:00Z', '3.10.0': '2026-02-01T00:00:00Z' };
  assert.equal(newestMatured(t, now, 1440), '3.10.0');
});

test('newestMatured takes an extra condition for a companion package', () => {
  assert.equal(
    newestMatured(time, now, 1440, version => version !== '8.1.8'),
    '8.1.7',
  );
});

test('readMinimumReleaseAge reads minutes from the workspace file and defaults to one day', () => {
  assert.equal(readMinimumReleaseAge('minimumReleaseAge: 2880 # two days\nallowBuilds: {}\n'), 2880);
  assert.equal(readMinimumReleaseAge('allowBuilds:\n  core-js: false\n'), 1440);
  assert.equal(readMinimumReleaseAge('minimumReleaseAge: 0\n'), 0);
});
