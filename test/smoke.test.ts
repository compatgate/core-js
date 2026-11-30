import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { packedTarball, smokeOptions, waitForVersion } from '../scripts/smoke.ts';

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

test('smokeOptions reads the version, the Node to run the consumer with and the work directory', () => {
  assert.deepEqual(smokeOptions([]), { work: undefined, version: undefined, node: process.execPath });
  assert.deepEqual(smokeOptions(['--version', '0.1.1', '--node', '/opt/node22/bin/node', '/tmp/work']), {
    work: '/tmp/work',
    version: '0.1.1',
    node: '/opt/node22/bin/node',
  });
  assert.throws(() => smokeOptions(['--other']), /Unknown option '--other'/);
});

test('waitForVersion asks the registry for the version until it answers', async () => {
  const urls: string[] = [];
  const answers = [404, 404, 200];
  const sleeps: number[] = [];
  await waitForVersion('0.1.1', {
    fetch: async url => {
      urls.push(String(url));
      return new Response(null, { status: answers.shift() });
    },
    sleep: async ms => {
      sleeps.push(ms);
    },
  });
  assert.deepEqual(urls, Array(3).fill('https://registry.npmjs.org/@compatgate%2fcore-js/0.1.1'));
  assert.deepEqual(sleeps, [20_000, 20_000]);
});

test('waitForVersion gives up after its attempts, without a pause after the last one, and names the version', async () => {
  let calls = 0;
  let sleeps = 0;
  await assert.rejects(
    waitForVersion('9.9.9', {
      fetch: async () => {
        calls += 1;
        return new Response(null, { status: 404 });
      },
      sleep: async () => {
        sleeps += 1;
      },
    }),
    /@compatgate\/core-js@9\.9\.9 is not on npm after 30 attempts/,
  );
  assert.equal(calls, 30);
  assert.equal(sleeps, 29);
});
