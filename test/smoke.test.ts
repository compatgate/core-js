import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { packedTarball } from '../scripts/smoke.ts';

const packDir = (...files: string[]): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'smoke-pack-'));
  for (const file of files) {
    writeFileSync(path.join(dir, file), '');
  }
  return dir;
};

test('packedTarball gives the path of the one tarball that pnpm pack wrote', () => {
  const dir = packDir('compatgate-core-js-0.1.0.tgz', 'notes.txt');
  assert.equal(packedTarball(dir), path.join(dir, 'compatgate-core-js-0.1.0.tgz'));
});

test('packedTarball throws when the directory has no tarball or more than one', () => {
  assert.throws(() => packedTarball(packDir()), /found 0/);
  assert.throws(() => packedTarball(packDir('a-0.1.0.tgz', 'a-0.1.1.tgz')), /found 2/);
});
