import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import type { CoreJs } from '../generator/types.ts';

interface FixtureOptions {
  modules?: string[];
  entries?: Record<string, string[]>;
  data?: CoreJs['data'];
}

/**
 * Writes `files` (paths relative to the package root) into a temporary directory and removes it after the test file.
 * Call it at the top level of a test file: `after` belongs to the file, not to one test.
 */
export function coreJsFixture(files: Record<string, string>, options: FixtureOptions = {}): CoreJs {
  const root = mkdtempSync(path.join(tmpdir(), 'compatgate-core-js-'));
  after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  const modules =
    options.modules ??
    Object.keys(files)
      .filter(file => file.startsWith('modules/') && file.endsWith('.js'))
      .map(file => path.basename(file, '.js'));

  return {
    root,
    version: '0.0.0',
    modules,
    data: options.data ?? Object.fromEntries(modules.map(name => [name, {}])),
    entries: options.entries ?? {},
  };
}
