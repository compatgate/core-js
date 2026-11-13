import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { isPublished } from '../scripts/release.ts';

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
