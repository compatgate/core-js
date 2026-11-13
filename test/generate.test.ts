import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test, type TestContext } from 'node:test';
import { main } from '../generator/generate.ts';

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

/** Runs `main` with quiet output and returns the error lines and the exit code. */
function run(t: TestContext, argv: string[]): { errors: string[]; exitCode: typeof process.exitCode } {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  const error = t.mock.method(console, 'error', () => {});
  main(argv, root);
  const exitCode = process.exitCode;
  process.exitCode = undefined;
  return { errors: error.mock.calls.map(call => String(call.arguments[0])), exitCode };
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
  assert.deepEqual(run(t, []), { errors: [], exitCode: undefined });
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
