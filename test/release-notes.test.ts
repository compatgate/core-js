import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notesOf } from '../scripts/release-notes.ts';

const CHANGELOG = `# @compatgate/core-js

## 0.2.0

### Minor Changes

- New rows.

\`\`\`md
## 0.1.9
\`\`\`

## 0.1.1

### Patch Changes

- A fix.
`;

test('notesOf gives the section of the version up to the next version, without the blank lines around', () => {
  assert.equal(notesOf(CHANGELOG, '0.2.0'), '### Minor Changes\n\n- New rows.\n\n```md\n## 0.1.9\n```');
});

test('notesOf gives the last section up to the end', () => {
  assert.equal(notesOf(CHANGELOG, '0.1.1'), '### Patch Changes\n\n- A fix.');
});

test('notesOf throws for a version without a section, even one that a code block names', () => {
  assert.throws(() => notesOf(CHANGELOG, '0.1.9'), /CHANGELOG.md has no section "## 0.1.9"/);
});
