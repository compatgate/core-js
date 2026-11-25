import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions } from '../src/versions.ts';

test('compareVersions compares each part as a number', () => {
  assert.equal(compareVersions('9', '10') < 0, true);
  assert.equal(compareVersions('3.47', '3.9') > 0, true);
  assert.equal(compareVersions('14', '14.0'), 0);
  assert.equal(compareVersions('14.1', '14') > 0, true);
});

test('compareVersions treats a missing part as 0 on either side', () => {
  assert.equal(compareVersions('3.9', '3.9.0'), 0);
  assert.equal(compareVersions('3.9.0', '3.9'), 0);
  assert.equal(compareVersions('3.9', '3.9.1') < 0, true);
  assert.equal(compareVersions('3.9.1', '3.9') > 0, true);
});
