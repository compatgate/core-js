import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test, type TestContext } from 'node:test';
import { main } from '../generator/generate.ts';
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

test('main --check names a stale file and fails', t => {
  appendFileSync(path.join(root, 'report.json'), ' ');
  unlinkSync(path.join(root, 'table.json'));
  assert.deepEqual(run(t, ['--check']), {
    errors: [
      'table.json is missing: run pnpm generate and commit the result.',
      'report.json is out of date: run pnpm generate and commit the result.',
    ],
    exitCode: 1,
  });
});

test('main --check fails on a file that it cannot read, instead of calling it missing', t => {
  unlinkSync(path.join(root, 'report.json'));
  mkdirSync(path.join(root, 'report.json'));
  assert.throws(() => run(t, ['--check']), { code: 'EISDIR' });
});
