import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test, type TestContext } from 'node:test';
import { formatJson } from '../generator/build.ts';
import { attempt, main, outcome, type Attempt } from '../generator/generate.ts';
import { coreJsFixture } from './fixture.ts';
import type { Report } from '../generator/report.ts';
import type { Table } from '../src/table.ts';

// The tests run in order and share the directory; each call of `main` runs one real generation.
const root = mkdtempSync(path.join(tmpdir(), 'compatgate-core-js-generate-'));
after(() => {
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  process.exitCode = undefined;
});

after(() => {
  process.exitCode = undefined;
});

interface Run {
  errors: string[];
  exitCode: typeof process.exitCode;
}

/** Runs `main` with quiet output and returns the error lines and the exit code; `logs` gets the lines of stdout. */
function run(t: TestContext, argv: string[], logs: string[] = []): Run {
  const log = t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  const error = t.mock.method(console, 'error', () => {});
  main(argv, root);
  const exitCode = process.exitCode;
  process.exitCode = undefined;
  logs.push(...log.mock.calls.map(call => String(call.arguments[0])));
  return { errors: error.mock.calls.map(call => String(call.arguments[0])), exitCode };
}

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(path.join(root, name), 'utf8'));
}

test('main --check reports missing files', t => {
  assert.deepEqual(run(t, ['--check']), {
    errors: [
      'table.json is missing: run pnpm generate and commit the result.',
      'report.json is missing: run pnpm generate and commit the result.',
    ],
    exitCode: 1,
  });
});

test('main writes the files and --check then passes', t => {
  const logs: string[] = [];
  assert.deepEqual(run(t, [], logs), { errors: [], exitCode: undefined });
  const table = readJson('table.json') as Table;
  const report = readJson('report.json') as Report;
  const warnings = report.freeIdentifiers.length + report.unresolvedReads.length;
  assert.deepEqual(logs, [
    `${Object.keys(table.features).length} features, ${report.discrepancies.length} version discrepancies between ` +
      `core-js and BCD, ${warnings} warnings (see report.json).`,
  ]);
  assert.deepEqual(run(t, ['--check']), { errors: [], exitCode: undefined });
});

test('main --check fails on one stale file', t => {
  appendFileSync(path.join(root, 'report.json'), ' ');
  assert.deepEqual(run(t, ['--check']), {
    errors: ['report.json is out of date: run pnpm generate and commit the result.'],
    exitCode: 1,
  });
});

test('main --check fails on a file that it cannot read, instead of calling it missing', t => {
  unlinkSync(path.join(root, 'report.json'));
  mkdirSync(path.join(root, 'report.json'));
  assert.throws(() => run(t, ['--check']), { code: 'EISDIR' });
});

test('main prints the problems of a failed generation and writes nothing', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'compatgate-core-js-generate-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const coreJs = coreJsFixture({ 'modules/es.x.js': '' }, { entries: { 'core-js/stable/x': ['es.x'] } });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  main([], dir, { coreJs, bcd: { __meta: { version: '1.0.0' } } });
  const lines = error.mock.calls.map(call => String(call.arguments[0]));
  assert.equal(process.exitCode, 1);
  assert.equal(lines[0], `The generation failed with ${lines.length - 1} problems:`);
  assert.ok(
    lines.includes(
      '  module es.x without a feature: no built-in has a BCD id; add a manual pair with ids or with notFeature',
    ),
  );
  assert.deepEqual(readdirSync(dir), []);
});

test('attempt rethrows an error other than a GenerationError', () => {
  const coreJs = coreJsFixture({});
  assert.throws(() => attempt({ coreJs, bcd: { __meta: { version: '1.0.0' } } }), { code: 'ENOENT' });
});

test('a failed generation fails with its problems', () => {
  assert.deepEqual(
    outcome({ problems: ['first', 'second'] }, false, () => assert.fail('nothing to read')),
    {
      errors: ['The generation failed with 2 problems:', '  first', '  second'],
      warnings: [],
      log: [],
      writes: [],
    },
  );
});

const table = { coreJs: '3.0.0', bcd: '1.0.0', features: { 'api.A': { modules: ['es.a'], dependencies: [] } } };
const discrepancy = { feature: 'api.A', module: 'es.a', browser: 'chrome', coreJs: '1', bcd: '2' };

function success(freeIdentifiers: string[], unresolvedReads: string[]): Attempt {
  return {
    generation: { table, freeIdentifiers, unresolvedReads },
    report: { coreJs: '3.0.0', bcd: '1.0.0', discrepancies: [discrepancy], freeIdentifiers, unresolvedReads },
  };
}

test('a generation writes the table and the report, and prints only the kinds of warnings it has', () => {
  assert.deepEqual(
    outcome(success(['free a'], []), false, () => assert.fail('nothing to read')),
    {
      errors: [],
      warnings: ['Bare reads of a global that a module in the entry defines (1):', '  free a'],
      log: ['1 features, 1 version discrepancies between core-js and BCD, 1 warnings (see report.json).'],
      writes: [
        ['table.json', formatJson(table)],
        [
          'report.json',
          formatJson({
            coreJs: '3.0.0',
            bcd: '1.0.0',
            discrepancies: [discrepancy],
            freeIdentifiers: ['free a'],
            unresolvedReads: [],
          }),
        ],
      ],
    },
  );
  const unresolved = outcome(success([], ['unresolved a']), false, () => undefined);
  assert.deepEqual(unresolved.warnings, [
    'Reads of a global with a name that the parser cannot compute (1):',
    '  unresolved a',
  ]);
  assert.deepEqual(unresolved.log, [
    '1 features, 1 version discrepancies between core-js and BCD, 1 warnings (see report.json).',
  ]);
});

test('a check writes nothing and names each file that differs', () => {
  const generated = success([], []);
  const files = new Map(outcome(generated, false, () => undefined).writes);
  const current = new Map([['report.json', `${files.get('report.json')} `]]);
  const result = outcome(generated, true, name => current.get(name));
  assert.deepEqual(result.writes, []);
  assert.deepEqual(result.errors, [
    'table.json is missing: run pnpm generate and commit the result.',
    'report.json is out of date: run pnpm generate and commit the result.',
  ]);
  assert.deepEqual(outcome(generated, true, name => files.get(name)).errors, []);
});
