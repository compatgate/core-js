import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReport, versionReport } from '../generator/report.ts';
import type { Table } from '../src/table.ts';
import type { CoreJs } from '../generator/types.ts';

function setup(coreJsTargets: Record<string, string>, support: Record<string, unknown>): [Table, CoreJs, object] {
  const table: Table = {
    coreJs: '0.0.0',
    bcd: '1.0.0',
    features: {
      'javascript.builtins.Math.x': { modules: ['es.x'], dependencies: [] },
    },
  };
  const coreJs: CoreJs = {
    root: '',
    version: '0.0.0',
    modules: ['es.x'],
    data: { 'es.x': coreJsTargets },
    entries: {},
  };
  const bcd = { javascript: { builtins: { Math: { x: { __compat: { support } } } } } };
  return [table, coreJs, bcd];
}

test('the version report lists a discrepancy and does not throw', () => {
  const [table, coreJs, bcd] = setup({ safari: '7.1' }, { safari: { version_added: '8' } });
  assert.deepEqual(versionReport(table, coreJs, bcd), [
    { feature: 'javascript.builtins.Math.x', module: 'es.x', browser: 'safari', coreJs: '7.1', bcd: '8' },
  ]);
});

test('the version report compares versions as numbers', () => {
  const [table, coreJs, bcd] = setup(
    { chrome: '9', firefox: '10' },
    {
      chrome: { version_added: '10' },
      firefox: { version_added: '9' },
    },
  );
  assert.deepEqual(versionReport(table, coreJs, bcd), [
    { feature: 'javascript.builtins.Math.x', module: 'es.x', browser: 'chrome', coreJs: '9', bcd: '10' },
  ]);
});

test('the version report maps browser names and reads ≤ as the version', () => {
  const [table, coreJs, bcd] = setup(
    { ios: '14', samsung: '10', android: '70', 'chrome-android': '70' },
    {
      safari_ios: { version_added: '14.5' },
      samsunginternet_android: [{ version_added: '≤11' }, { version_added: '5', flags: [] }],
      webview_android: { version_added: '70' },
      chrome_android: { version_added: '71' },
    },
  );
  assert.deepEqual(
    versionReport(table, coreJs, bcd).map(item => `${item.browser} ${item.coreJs} ${item.bcd}`),
    ['chrome-android 70 71', 'ios 14 14.5', 'samsung 10 11'],
  );
});

test('the version report skips values that are not versions and browsers that core-js does not list', () => {
  const [table, coreJs, bcd] = setup(
    { chrome: '1', firefox: '1', safari: '1', edge: '1' },
    {
      chrome: { version_added: true },
      firefox: { version_added: false },
      safari: { version_added: 'preview' },
      edge: { version_added: null },
      opera: { version_added: '99' },
    },
  );
  assert.deepEqual(versionReport(table, coreJs, bcd), []);
});

test('the version report is sorted by feature, module and browser', () => {
  const table: Table = {
    coreJs: '0.0.0',
    bcd: '1.0.0',
    features: {
      'api.B': { modules: ['es.b', 'es.a'], dependencies: [] },
      'api.A': { modules: ['es.a'], dependencies: [] },
    },
  };
  const coreJs: CoreJs = {
    root: '',
    version: '0.0.0',
    modules: ['es.b', 'es.a'],
    data: { 'es.a': { safari: '1', chrome: '1' }, 'es.b': { chrome: '1' } },
    entries: {},
  };
  const support = { chrome: { version_added: '2' }, safari: { version_added: '2' } };
  const bcd = { api: { A: { __compat: { support } }, B: { __compat: { support } } } };
  assert.deepEqual(
    versionReport(table, coreJs, bcd).map(item => `${item.feature} ${item.module} ${item.browser}`),
    ['api.A es.a chrome', 'api.A es.a safari', 'api.B es.a chrome', 'api.B es.a safari', 'api.B es.b chrome'],
  );
});

test('the version report takes the first statement without flags, prefix or alternative name', () => {
  const [table, coreJs, bcd] = setup(
    { chrome: '10', firefox: '10', safari: '10', edge: '10' },
    {
      chrome: [{ version_added: '5', flags: [{ type: 'preference', name: 'x' }] }, { version_added: '20' }],
      firefox: [{ version_added: '5', prefix: 'moz' }, { version_added: '30' }],
      safari: [{ version_added: '5', alternative_name: 'webkitX' }, { version_added: '40' }],
      edge: [{ version_added: '5', flags: [] }],
    },
  );
  assert.deepEqual(
    versionReport(table, coreJs, bcd).map(item => `${item.browser} ${item.bcd}`),
    ['chrome 20', 'firefox 30', 'safari 40'],
  );
});

test('the report keeps the dependency warnings, sorted by code unit', () => {
  const [table, coreJs, bcd] = setup({}, {});
  const report = buildReport(
    { table, freeIdentifiers: ['es.b: reads B', 'es.a: reads A'], unresolvedReads: ['modules/es.x.js line 2', 'Z'] },
    coreJs,
    bcd,
  );
  assert.deepEqual(report, {
    coreJs: '0.0.0',
    bcd: '1.0.0',
    discrepancies: [],
    freeIdentifiers: ['es.a: reads A', 'es.b: reads B'],
    unresolvedReads: ['Z', 'modules/es.x.js line 2'],
  });
});

test('the report sorts warnings whatever the input order', () => {
  const [table, coreJs, bcd] = setup({}, {});
  const list = ['c', 'a', 'b', 'e', 'd', 'a2'];
  const sorted = ['a', 'a2', 'b', 'c', 'd', 'e'];
  const forward = buildReport({ table, freeIdentifiers: list, unresolvedReads: [...list].reverse() }, coreJs, bcd);
  assert.deepEqual(forward.freeIdentifiers, sorted);
  assert.deepEqual(forward.unresolvedReads, sorted);
});

test('the version report skips features that BCD does not describe with support data', () => {
  const table: Table = {
    coreJs: '0.0.0',
    bcd: '1.0.0',
    features: {
      'api.Gone': { modules: ['es.x'], dependencies: [] },
      'api.Null.child': { modules: ['es.x'], dependencies: [] },
      'api.Text.length': { modules: ['es.x'], dependencies: [] },
      'api.NoSupport': { modules: ['es.x'], dependencies: [] },
      'api.NullSupport': { modules: ['es.x'], dependencies: [] },
      'api.TextSupport': { modules: ['es.x'], dependencies: [] },
      'api.constructor': { modules: ['es.x'], dependencies: [] },
      'api.Ok': { modules: ['es.x'], dependencies: [] },
    },
  };
  const coreJs: CoreJs = {
    root: '',
    version: '0.0.0',
    modules: ['es.x'],
    data: { 'es.x': { chrome: '1' } },
    entries: {},
  };
  const bcd = {
    api: {
      Null: null,
      Text: 'text',
      NoSupport: { __compat: {} },
      NullSupport: { __compat: { support: null } },
      TextSupport: { __compat: { support: 'chrome' } },
      Ok: { __compat: { support: { chrome: { version_added: '2' } } } },
    },
  };
  assert.deepEqual(
    versionReport(table, coreJs, bcd).map(item => item.feature),
    ['api.Ok'],
  );
});

// The feature decides first: a later feature with an earlier module must still come second.
test('the version report orders by feature before module, whatever the table order', () => {
  const coreJs: CoreJs = {
    root: '',
    version: '0.0.0',
    modules: ['es.a', 'es.b'],
    data: { 'es.a': { chrome: '1' }, 'es.b': { chrome: '1' } },
    entries: {},
  };
  const support = { chrome: { version_added: '2' } };
  const bcd = { api: { A: { __compat: { support } }, B: { __compat: { support } } } };
  const rowsA = { 'api.A': { modules: ['es.b'], dependencies: [] } };
  const rowsB = { 'api.B': { modules: ['es.a'], dependencies: [] } };
  for (const features of [
    { ...rowsA, ...rowsB },
    { ...rowsB, ...rowsA },
  ]) {
    const table: Table = { coreJs: '0.0.0', bcd: '1.0.0', features };
    assert.deepEqual(
      versionReport(table, coreJs, bcd).map(item => `${item.feature} ${item.module}`),
      ['api.A es.b', 'api.B es.a'],
    );
  }
});

test('the version report skips a module that core-js has no data for', () => {
  const table: Table = {
    coreJs: '0.0.0',
    bcd: '1.0.0',
    features: { 'api.A': { modules: ['es.unknown', 'constructor'], dependencies: [] } },
  };
  const coreJs: CoreJs = { root: '', version: '0.0.0', modules: [], data: {}, entries: {} };
  const bcd = { api: { A: { __compat: { support: { chrome: { version_added: '2' } } } } } };
  assert.deepEqual(versionReport(table, coreJs, bcd), []);
});
