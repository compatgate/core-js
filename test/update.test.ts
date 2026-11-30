import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import type { Discrepancy } from '../generator/report.ts';
import type { Table } from '../src/table.ts';
import {
  applyUpdates,
  bodyPath,
  fetchRegistry,
  installCommands,
  newDiscrepancies,
  newestMatured,
  newWarnings,
  planUpdates,
  prBody,
  readMinimumReleaseAge,
  readReport,
  run,
  needsRelease,
  changeSummary,
  tableChanges,
  type Manifest,
  type PlannedUpdate,
  type Registry,
  type ReportLists,
  type Snapshot,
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

const snapshotOf = (
  table: Table,
  report: Partial<ReportLists> = {},
  dependencies: Record<string, string> = { 'core-js-compat': '3.51.0' },
): Snapshot => ({
  table: JSON.stringify(table),
  dependencies,
  report: { discrepancies: [], unresolvedReads: [], ...report },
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
    before: snapshotOf(tableBefore, { discrepancies: [a], unresolvedReads: ['old'] }),
    after: snapshotOf(tableAfter, {
      discrepancies: [a, b],
      unresolvedReads: ['old', 'modules/es.a.js line 3: unknown'],
    }),
    failures: ['`pnpm add` failed: one', '`pnpm add --save-dev` failed: two'],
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
      '`pnpm add` failed: one',
      '',
      '`pnpm add --save-dev` failed: two',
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
    before: snapshotOf(tableOf({ 'api.A': { modules: ['web.a'], dependencies: [] } })),
    after: snapshotOf(tableOf({ 'api.A': { modules: ['web.b'], dependencies: [] } })),
    failures: [],
  });
  assert.deepEqual(headings(onlyChanged), ['### Changed']);
  assert.match(onlyChanged, /0 ids added, 0 removed, 1 with other modules or dependencies\./);
  const onlyAdded = prBody({
    updates: [],
    before: snapshotOf(tableOf({})),
    after: snapshotOf(tableOf({ 'api.A': { modules: ['web.a'], dependencies: [] } }), {
      unresolvedReads: ['modules/es.a.js line 3: unknown'],
    }),
    failures: [],
  });
  assert.deepEqual(headings(onlyAdded), [
    '### Added',
    '### Reads of a global with a name that the parser cannot compute',
  ]);
  const onlyRemoved = prBody({
    updates: [],
    before: snapshotOf(tableOf({ 'api.A': { modules: ['web.a'], dependencies: [] } })),
    after: snapshotOf(tableOf({})),
    failures: [],
  });
  assert.deepEqual(headings(onlyRemoved), ['### Removed']);
});

test('prBody without changes, warnings, discrepancies and a failure says so', () => {
  const body = prBody({
    updates: [{ name: 'core-js', from: '1.0.0', to: '1.0.1' }],
    // Entries that were there before are not new.
    before: snapshotOf(tableBefore, { discrepancies: [a], unresolvedReads: ['y'] }),
    after: snapshotOf(tableBefore, { discrepancies: [a], unresolvedReads: ['y'] }),
    failures: [],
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
  assert.deepEqual(readReport(file), { discrepancies: [], unresolvedReads: [] });
  const lists = { discrepancies: [a], unresolvedReads: ['y'] };
  writeFileSync(file, JSON.stringify({ coreJs: '3.51.0', bcd: '8.1.8', ...lists }));
  assert.deepEqual(readReport(file), lists);
  writeFileSync(file, '{ not json');
  assert.throws(() => readReport(file), SyntaxError);
  // A directory is another error than a missing file.
  assert.throws(() => readReport(dir), /EISDIR/);
});

test('needsRelease needs passing steps and a change of the table or of dependencies', () => {
  const before = snapshotOf(tableBefore);
  assert.equal(needsRelease([], before, snapshotOf(tableAfter)), true);
  assert.equal(needsRelease([], before, snapshotOf(tableBefore, {}, { 'core-js-compat': '3.52.0' })), true);
  // A devDependency-only update (@compatgate/core) changes neither; a new warning in the report does not count.
  assert.equal(needsRelease([], before, snapshotOf(tableBefore, { unresolvedReads: ['x'] })), false);
  // A merge of a red PR with the bump would release the new core-js-compat with the old table.
  assert.equal(needsRelease(['`pnpm test` failed'], before, snapshotOf(tableAfter)), false);
});

const manifest: Manifest = {
  dependencies: { 'core-js-compat': '3.51.0' },
  devDependencies: { '@compatgate/core': '0.2.0', '@mdn/browser-compat-data': '^8.1.8', 'core-js': '3.51.0' },
};
const old = '2026-01-01T00:00:00Z';
const fresh = '2026-11-13T11:00:00Z';
const registries = (versions: { compat: string; coreJs: string; bcd: string; core: string }) => ({
  coreJsCompat: registry({ '3.51.0': old, [versions.compat]: old }),
  coreJs: registry({ '3.51.0': old, [versions.coreJs]: old }),
  bcd: registry({ '8.1.8': old, [versions.bcd]: old }),
  core: registry({ '0.2.0': old, [versions.core]: old }),
});

test('planUpdates updates each package with a newer matured version, core-js together with core-js-compat', () => {
  const all = registries({ compat: '3.52.0', coreJs: '3.52.0', bcd: '8.1.9', core: '0.3.0' });
  assert.deepEqual(planUpdates(manifest, all, now, 1440), [
    { name: 'core-js-compat', from: '3.51.0', to: '3.52.0', dev: false },
    { name: 'core-js', from: '3.51.0', to: '3.52.0', dev: true },
    // The range sign of package.json is not part of the version.
    { name: '@mdn/browser-compat-data', from: '8.1.8', to: '8.1.9', dev: true },
    { name: '@compatgate/core', from: '0.2.0', to: '0.3.0', dev: true },
  ]);
});

test('planUpdates leaves a package at its version when the registry has no newer matured one', () => {
  const same = registries({ compat: '3.51.0', coreJs: '3.51.0', bcd: '8.1.8', core: '0.2.0' });
  assert.deepEqual(planUpdates(manifest, same, now, 1440), []);
  const older = registries({ compat: '3.50.0', coreJs: '3.50.0', bcd: '8.1.7', core: '0.1.0' });
  assert.deepEqual(planUpdates(manifest, older, now, 1440), []);
  const young = {
    ...same,
    bcd: registry({ '8.1.8': old, '8.1.9': fresh }),
  };
  assert.deepEqual(planUpdates(manifest, young, now, 1440), []);
});

test('planUpdates keeps core-js-compat until core-js has the same version old enough', () => {
  const lagging = {
    ...registries({ compat: '3.52.0', coreJs: '3.51.0', bcd: '8.1.8', core: '0.2.0' }),
    coreJs: registry({ '3.51.0': old, '3.52.0': fresh }),
  };
  assert.deepEqual(planUpdates(manifest, lagging, now, 1440), []);
});

const compatUpdate: PlannedUpdate = { name: 'core-js-compat', from: '3.51.0', to: '3.52.0', dev: false };
const coreJsUpdate: PlannedUpdate = { name: 'core-js', from: '3.51.0', to: '3.52.0', dev: true };
const coreUpdate: PlannedUpdate = { name: '@compatgate/core', from: '0.2.0', to: '0.3.0', dev: true };

test('installCommands adds each group of package.json with exact versions, and skips an empty group', () => {
  assert.deepEqual(installCommands([compatUpdate, coreJsUpdate, coreUpdate]), [
    ['add', '--save-exact', 'core-js-compat@3.52.0'],
    ['add', '--save-dev', '--save-exact', 'core-js@3.52.0', '@compatgate/core@0.3.0'],
  ]);
  assert.deepEqual(installCommands([coreUpdate]), [['add', '--save-dev', '--save-exact', '@compatgate/core@0.3.0']]);
  assert.deepEqual(installCommands([compatUpdate]), [['add', '--save-exact', 'core-js-compat@3.52.0']]);
});

/** Runs the steps with a fake runner: `failing` names the commands that fail, `after` is the tree after the steps. */
function applyWith(failing: readonly string[], after: Snapshot) {
  const commands: string[] = [];
  const snapshots = [snapshotOf(tableBefore), after];
  const result = applyUpdates([compatUpdate, coreJsUpdate], {
    run: (command, args) => {
      const line = [command, ...args].join(' ');
      commands.push(line);
      return failing.includes(line) ? `\`${line}\` failed` : undefined;
    },
    snapshot: () => snapshots.shift()!,
  });
  return { commands, ...result };
}

const ADD = 'pnpm add --save-exact core-js-compat@3.52.0';
const ADD_DEV = 'pnpm add --save-dev --save-exact core-js@3.52.0';
const SUMMARY =
  'Updates core-js-compat 3.51.0 -> 3.52.0 and core-js 3.51.0 -> 3.52.0. The table: 1 id added, 1 removed, 2 changed.';
const INTENT = `pnpm change @compatgate/core-js --bump patch --summary ${SUMMARY}`;

test('applyUpdates installs, generates, tests and raises the patch when the table changed', () => {
  const after = snapshotOf(tableAfter);
  assert.deepEqual(applyWith([], after), {
    commands: [ADD, ADD_DEV, 'pnpm run generate', 'pnpm test', INTENT],
    before: snapshotOf(tableBefore),
    after,
    failures: [],
  });
});

test('applyUpdates does not raise the patch when nothing that reaches consumers changed', () => {
  assert.deepEqual(applyWith([], snapshotOf(tableBefore)).commands, [ADD, ADD_DEV, 'pnpm run generate', 'pnpm test']);
});

test('applyUpdates runs every install but nothing after a failed one', () => {
  const { commands, failures } = applyWith([ADD], snapshotOf(tableAfter));
  assert.deepEqual(commands, [ADD, ADD_DEV]);
  assert.deepEqual(failures, [`\`${ADD}\` failed`]);
});

test('applyUpdates skips the tests after a failed generator and the bump after failed tests', () => {
  const generator = applyWith(['pnpm run generate'], snapshotOf(tableAfter));
  assert.deepEqual(generator.commands, [ADD, ADD_DEV, 'pnpm run generate']);
  assert.deepEqual(generator.failures, ['`pnpm run generate` failed']);
  const tests = applyWith(['pnpm test'], snapshotOf(tableAfter));
  assert.deepEqual(tests.commands, [ADD, ADD_DEV, 'pnpm run generate', 'pnpm test']);
  assert.deepEqual(tests.failures, ['`pnpm test` failed']);
});

test('applyUpdates reports a failed bump', () => {
  assert.deepEqual(applyWith([INTENT], snapshotOf(tableAfter)).failures, [`\`${INTENT}\` failed`]);
});

test('bodyPath puts the description into the temporary directory of the runner, outside the working tree', () => {
  assert.equal(bodyPath({ RUNNER_TEMP: '/runner/temp' }), '/runner/temp/update-pr-body.md');
  // Outside CI: a new directory of its own, so that no file that another user put into the shared tmpdir is written.
  const first = bodyPath({});
  const second = bodyPath({});
  assert.equal(path.dirname(path.dirname(first)), tmpdir());
  assert.equal(path.basename(first), 'update-pr-body.md');
  assert.notEqual(path.dirname(first), path.dirname(second));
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

test('changeSummary names the updated packages and counts the changed rows', () => {
  assert.equal(changeSummary([compatUpdate, coreJsUpdate], snapshotOf(tableBefore), snapshotOf(tableAfter)), SUMMARY);
  // One package and a table that only changes rows.
  const moved = tableOf({ ...tableBefore.features, 'api.Deps': { modules: ['es.x'], dependencies: [] } });
  assert.equal(
    changeSummary([compatUpdate], snapshotOf(tableBefore), snapshotOf(moved)),
    'Updates core-js-compat 3.51.0 -> 3.52.0. The table: 0 ids added, 0 removed, 1 changed.',
  );
});
