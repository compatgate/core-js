import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Discrepancy } from '../generator/report.ts';
import type { Table } from '../generator/types.ts';
import {
  newDiscrepancies,
  newestMatured,
  newWarnings,
  prBody,
  readMinimumReleaseAge,
  readReport,
  shouldBumpVersion,
  tableChanges,
  type Registry,
} from '../scripts/update.ts';

const a: Discrepancy = { feature: 'api.A', module: 'web.a', browser: 'chrome', coreJs: '90', bcd: '91' };
const b: Discrepancy = { feature: 'api.B', module: 'web.b', browser: 'safari', coreJs: '15', bcd: '16' };

test('newDiscrepancies keeps only added entries', () => {
  assert.deepEqual(newDiscrepancies([a], [{ ...a }, b]), [b]);
  assert.deepEqual(newDiscrepancies([a, b], [a]), []);
});

test('newWarnings keeps only added entries', () => {
  assert.deepEqual(newWarnings(['x', 'y'], ['y', 'z']), ['z']);
  assert.deepEqual(newWarnings(['x'], []), []);
});

const tableOf = (features: Table['features']): Table => ({ coreJs: '3.51.0', bcd: '8.1.8', features });
const tableBefore = tableOf({
  'api.Gone': { modules: ['web.gone'], dependencies: [] },
  'api.Kept': { modules: ['web.kept'], dependencies: [] },
  'api.Moved': { modules: ['web.a'], dependencies: [] },
  'api.Deps': { modules: ['es.x'], dependencies: ['es.y'] },
});
const tableAfter = tableOf({
  'api.Deps': { modules: ['es.x'], dependencies: [] },
  'api.Kept': { modules: ['web.kept'], dependencies: [] },
  'api.Moved': { modules: ['web.b'], dependencies: [] },
  'api.New': { modules: ['web.new'], dependencies: ['es.y'] },
});

test('tableChanges lists added and removed ids and ids with other modules or dependencies', () => {
  assert.deepEqual(tableChanges(tableBefore, tableAfter), {
    added: ['api.New'],
    removed: ['api.Gone'],
    changed: ['api.Deps', 'api.Moved'],
  });
  assert.deepEqual(tableChanges(tableBefore, tableBefore), { added: [], removed: [], changed: [] });
});

test('prBody names updates, table changes, new warnings, new discrepancies and the failure', () => {
  const body = prBody({
    updates: [{ name: 'core-js-compat', from: '3.51.0', to: '3.52.0' }],
    added: [b],
    warnings: { freeIdentifiers: ['es.a: reads B by name'], unresolvedReads: ['modules/es.a.js line 3: unknown'] },
    table: { before: tableBefore, after: tableAfter },
    failure: 'pnpm test failed: boom',
  });
  assert.match(body, /core-js-compat/);
  assert.match(body, /3\.51\.0/);
  assert.match(body, /3\.52\.0/);
  assert.match(body, /1 ids added, 1 removed, 2 with other modules or dependencies/);
  assert.match(body, /- `api\.New`: modules `web\.new`; dependencies `es\.y`/);
  assert.match(body, /- `api\.Gone`: modules `web\.gone`; dependencies none/);
  assert.match(body, /- `api\.Moved`: modules `web\.a`; dependencies none -> modules `web\.b`; dependencies none/);
  assert.match(body, /- `es\.a: reads B by name`/);
  assert.match(body, /- `modules\/es\.a\.js line 3: unknown`/);
  assert.match(body, /safari/);
  assert.match(body, /api\.B/);
  assert.match(body, /pnpm test failed: boom/);
});

test('prBody without changes, warnings, discrepancies and a failure says so', () => {
  const body = prBody({
    updates: [{ name: 'core-js', from: '1.0.0', to: '1.0.1' }],
    added: [],
    warnings: { freeIdentifiers: [], unresolvedReads: [] },
    table: { before: tableBefore, after: tableBefore },
  });
  assert.doesNotMatch(body, /failed/i);
  assert.match(body, /The rows of `table\.json` did not change/);
  assert.match(body, /No new warnings/);
  assert.match(body, /No new discrepancies/);
});

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-11-13T12:00:00Z');
const time: Record<string, string> = {
  created: '2026-01-01T00:00:00Z',
  modified: '2026-11-12T00:00:00Z',
  '8.1.7': '2026-10-22T13:21:47Z',
  '8.1.8': '2026-11-02T14:21:45Z',
  '8.1.9': '2026-11-12T14:13:18Z',
  '9.0.0-beta.1': '2026-10-01T00:00:00Z',
};

const registry = (t: Record<string, string>): Registry => ({
  time: t,
  versions: Object.keys(t).filter(name => name !== 'created' && name !== 'modified'),
});

test('newestMatured skips a version younger than the release age', () => {
  assert.equal(newestMatured(registry(time), now, 1440), '8.1.8');
  assert.equal(newestMatured(registry(time), now + DAY, 1440), '8.1.9');
});

test('newestMatured ignores prereleases and the created and modified keys', () => {
  assert.equal(newestMatured(registry(time), now, 0), '8.1.9');
  assert.equal(newestMatured(registry({ created: time['created']!, '1.0.0-rc.1': time['8.1.7']! }), now, 0), undefined);
});

test('newestMatured compares versions as numbers', () => {
  const t = { '3.9.0': '2026-01-01T00:00:00Z', '3.10.0': '2026-02-01T00:00:00Z' };
  assert.equal(newestMatured(registry(t), now, 1440), '3.10.0');
});

test('newestMatured takes an extra condition for a companion package', () => {
  assert.equal(
    newestMatured(registry(time), now, 1440, version => version !== '8.1.8'),
    '8.1.7',
  );
});

test('newestMatured skips a version that time lists but versions does not (unpublished)', () => {
  const unpublished: Registry = { time, versions: ['8.1.7', '8.1.8'] };
  assert.equal(newestMatured(unpublished, now + DAY, 1440), '8.1.8');
  assert.equal(newestMatured({ time, versions: [] }, now, 0), undefined);
});

test('readMinimumReleaseAge reads minutes from the workspace file and defaults to one day', () => {
  assert.equal(readMinimumReleaseAge('minimumReleaseAge: 2880 # two days\nallowBuilds: {}\n'), 2880);
  assert.equal(readMinimumReleaseAge('allowBuilds:\n  core-js: false\n'), 1440);
  assert.equal(readMinimumReleaseAge('minimumReleaseAge: 0\n'), 0);
});

test('readReport gives empty lists for a missing file and throws on a malformed one', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'update-report-'));
  const file = path.join(dir, 'report.json');
  assert.deepEqual(readReport(file), { discrepancies: [], freeIdentifiers: [], unresolvedReads: [] });
  const lists = { discrepancies: [a], freeIdentifiers: ['x'], unresolvedReads: ['y'] };
  writeFileSync(file, JSON.stringify({ coreJs: '3.51.0', bcd: '8.1.8', ...lists }));
  assert.deepEqual(readReport(file), lists);
  writeFileSync(file, '{ not json');
  assert.throws(() => readReport(file), SyntaxError);
  // A directory is another error than a missing file.
  assert.throws(() => readReport(dir), /EISDIR/);
});

test('shouldBumpVersion needs an install, a generation, passing tests and a change that reaches consumers', () => {
  const ok = { installed: true, generated: true, tested: true };
  assert.equal(shouldBumpVersion({ ...ok, tableChanged: true, dependenciesChanged: false }), true);
  assert.equal(shouldBumpVersion({ ...ok, tableChanged: false, dependenciesChanged: true }), true);
  // A devDependency-only update (@compatgate/core) changes neither.
  assert.equal(shouldBumpVersion({ ...ok, tableChanged: false, dependenciesChanged: false }), false);
  const changed = { tableChanged: true, dependenciesChanged: true };
  assert.equal(shouldBumpVersion({ ...ok, installed: false, ...changed }), false);
  // A merge of a red PR with the bump would release the new core-js-compat with the old table.
  assert.equal(shouldBumpVersion({ ...ok, generated: false, ...changed }), false);
  assert.equal(shouldBumpVersion({ ...ok, tested: false, ...changed }), false);
});
