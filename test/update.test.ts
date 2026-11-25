import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import type { Discrepancy } from '../generator/report.ts';
import type { Table } from '../src/table.ts';
import {
  fetchRegistry,
  newDiscrepancies,
  newestMatured,
  newWarnings,
  prBody,
  readMinimumReleaseAge,
  readReport,
  run,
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

test('prBody writes every section in a fixed order', () => {
  const body = prBody({
    updates: [{ name: 'core-js-compat', from: '3.51.0', to: '3.52.0' }],
    added: [b],
    warnings: { freeIdentifiers: ['es.a: reads B by name'], unresolvedReads: ['modules/es.a.js line 3: unknown'] },
    table: { before: tableBefore, after: tableAfter },
    failure: 'pnpm test failed: boom',
  });
  assert.equal(
    body,
    [
      'Daily update of the data sources.',
      '',
      '## Updated packages',
      '',
      '- `core-js-compat`: 3.51.0 -> 3.52.0',
      '',
      '## Changes of the table',
      '',
      '1 ids added, 1 removed, 2 with other modules or dependencies.',
      '',
      '### Added',
      '',
      '- `api.New`: modules `web.new`; dependencies `es.y`',
      '',
      '### Removed',
      '',
      '- `api.Gone`: modules `web.gone`; dependencies none',
      '',
      '### Changed',
      '',
      '- `api.Deps`: modules `es.x`; dependencies `es.y` -> modules `es.x`; dependencies none',
      '- `api.Moved`: modules `web.a`; dependencies none -> modules `web.b`; dependencies none',
      '',
      '## New warnings of the dependency rule',
      '',
      'The generator does not fail on these warnings, so decide on each one. A dependency that the rule misses lets a',
      'project load a polyfill that does not work.',
      '',
      '### Bare reads of a global that a module in the entry defines',
      '',
      '- `es.a: reads B by name`',
      '',
      '### Reads of a global with a name that the parser cannot compute',
      '',
      '- `modules/es.a.js line 3: unknown`',
      '',
      '## New discrepancies between core-js and BCD',
      '',
      '| Feature | Module | Browser | core-js | BCD |',
      '| --- | --- | --- | --- | --- |',
      '| `api.B` | `web.b` | safari | 15 | 16 |',
      '',
      '## Failure',
      '',
      'A step failed, so the PR needs a decision: an entry in the lists of the generator, an exception in a test, or a fix.',
      'If `test/compatgate.test.ts` fails on new ids after `@mdn/browser-compat-data` moved ahead of `@compatgate/core`,',
      'wait for the next `@compatgate/core` release: its detector reads an older BCD snapshot.',
      '',
      '`````',
      'pnpm test failed: boom',
      '`````',
      '',
      'Mark the PR ready for review to start CI: a PR of `GITHUB_TOKEN` starts no workflow.',
      '',
    ].join('\n'),
  );
});

test('prBody leaves out the heading of an empty list', () => {
  const headings = (body: string): string[] => body.split('\n').filter(line => line.startsWith('### '));
  const onlyChanged = prBody({
    updates: [],
    added: [],
    warnings: { freeIdentifiers: ['es.a: reads B by name'], unresolvedReads: [] },
    table: {
      before: tableOf({ 'api.A': { modules: ['web.a'], dependencies: [] } }),
      after: tableOf({ 'api.A': { modules: ['web.b'], dependencies: [] } }),
    },
  });
  assert.deepEqual(headings(onlyChanged), [
    '### Changed',
    '### Bare reads of a global that a module in the entry defines',
  ]);
  assert.match(onlyChanged, /0 ids added, 0 removed, 1 with other modules or dependencies\./);
  const onlyAdded = prBody({
    updates: [],
    added: [],
    warnings: { freeIdentifiers: [], unresolvedReads: ['modules/es.a.js line 3: unknown'] },
    table: { before: tableOf({}), after: tableOf({ 'api.A': { modules: ['web.a'], dependencies: [] } }) },
  });
  assert.deepEqual(headings(onlyAdded), [
    '### Added',
    '### Reads of a global with a name that the parser cannot compute',
  ]);
  const onlyRemoved = prBody({
    updates: [],
    added: [],
    warnings: { freeIdentifiers: [], unresolvedReads: [] },
    table: { before: tableOf({ 'api.A': { modules: ['web.a'], dependencies: [] } }), after: tableOf({}) },
  });
  assert.deepEqual(headings(onlyRemoved), ['### Removed']);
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

test('newestMatured takes a version exactly as old as the release age', () => {
  assert.equal(newestMatured(registry({ '1.0.0': '2026-11-12T12:00:00Z' }), now, 1440), '1.0.0');
  assert.equal(newestMatured(registry({ '1.0.0': '2026-11-12T12:00:01Z' }), now, 1440), undefined);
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

test('fetchRegistry reads the time and the version names of a package', async () => {
  const document = { time: { '1.0.0': '2026-01-01T00:00:00Z' }, versions: { '1.0.0': {}, '1.1.0': {} } };
  const fetchMock = mock.method(globalThis, 'fetch', async () => Response.json(document));
  try {
    assert.deepEqual(await fetchRegistry('@compatgate/core'), { time: document.time, versions: ['1.0.0', '1.1.0'] });
    assert.equal(fetchMock.mock.calls[0]?.arguments[0], 'https://registry.npmjs.org/@compatgate%2Fcore');
  } finally {
    fetchMock.mock.restore();
  }
});

test('fetchRegistry throws when the registry does not answer with a document', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  try {
    await assert.rejects(fetchRegistry('core-js'), /503 for core-js/);
  } finally {
    fetchMock.mock.restore();
  }
});

test('run returns nothing for a command that succeeds, even with a large output', () => {
  assert.equal(run(process.execPath, ['-e', 'process.stdout.write("x".repeat(100000))']), undefined);
});

test('run returns the command and the end of its output when it fails', () => {
  const script = 'process.stdout.write("a".repeat(5000)); process.stderr.write("reason"); process.exit(1)';
  assert.equal(
    run(process.execPath, ['-e', script]),
    `\`${process.execPath} -e ${script}\` failed:\n${'a'.repeat(3994)}reason`,
  );
});
