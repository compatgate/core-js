import { readFileSync } from 'node:fs';

/**
 * The notes of the GitHub Release of a version: its section of `CHANGELOG.md`, which `pnpm version -r` writes. The
 * section runs from `## <version>` to the next heading of level 1 or 2. A heading inside a fenced block of code is
 * text: a changelog entry may quote Markdown.
 */
export function notesOf(changelog: string, version: string): string {
  const lines = changelog.split('\n');
  let fenced = false;
  let start = -1;
  let end = lines.length;
  for (const [index, line] of lines.entries()) {
    if (line.startsWith('```')) {
      fenced = !fenced;
    } else if (!fenced && /^##? /.test(line)) {
      if (start !== -1) {
        end = index;
        break;
      }
      if (line === `## ${version}`) {
        start = index + 1;
      }
    }
  }
  if (start === -1) {
    throw new Error(`CHANGELOG.md has no section "## ${version}"`);
  }
  return lines.slice(start, end).join('\n').trim();
}

if (import.meta.main) {
  const [version] = process.argv.slice(2);
  if (version === undefined) {
    throw new Error('usage: node scripts/release-notes.ts <version>');
  }
  console.log(notesOf(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), version));
}
