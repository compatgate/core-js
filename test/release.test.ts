import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { isPublished, main } from '../scripts/release.ts';

test('isPublished reads the registry: 200 is published, 404 is not', async () => {
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    async (url: string) => new Response(null, { status: url.endsWith('/1.0.0') ? 200 : 404 }),
  );
  try {
    assert.equal(await isPublished('@compatgate/core-js', '1.0.0'), true);
    assert.equal(await isPublished('@compatgate/core-js', '1.0.1'), false);
    assert.equal(fetchMock.mock.calls[0]?.arguments[0], 'https://registry.npmjs.org/@compatgate%2Fcore-js/1.0.0');
  } finally {
    fetchMock.mock.restore();
  }
});

test('isPublished throws on another status, so that a registry outage never reads as unpublished', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  try {
    await assert.rejects(isPublished('@compatgate/core-js', '1.0.0'), /503/);
  } finally {
    fetchMock.mock.restore();
  }
});

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

async function outputOf(status: number): Promise<unknown[]> {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status }));
  const logMock = mock.method(console, 'log', () => {});
  try {
    await main();
    return logMock.mock.calls.map(call => call.arguments[0]);
  } finally {
    logMock.mock.restore();
    fetchMock.mock.restore();
  }
}

test('main prints the version of package.json and asks to publish it when npm does not have it', async () => {
  assert.deepEqual(await outputOf(404), [`version=${version}`, 'publish=true']);
});

test('main prints publish=false when npm has the version', async () => {
  assert.deepEqual(await outputOf(200), [`version=${version}`, 'publish=false']);
});
