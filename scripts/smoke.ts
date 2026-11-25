import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/**
 * Runs in a project that installed the tarball. It imports the package by its name, so it reads `dist/` and
 * `table.json` of the tarball, not the sources of the repository.
 */
const CONSUMER = `
import assert from 'node:assert/strict';
import { resolvePolyfills } from '@compatgate/core-js';

const result = resolvePolyfills({
  features: ['javascript.builtins.Array.toSorted', 'javascript.builtins.Iterator.map'],
  targets: 'safari 15.6',
  coreJsVersion: '3.51.0',
});
console.log(JSON.stringify(Object.fromEntries(result)));
assert.deepEqual(result.get('javascript.builtins.Array.toSorted'), { status: 'polyfill', modules: ['es.array.to-sorted'] });
assert.deepEqual(result.get('javascript.builtins.Iterator.map'), {
  status: 'polyfill',
  modules: ['es.iterator.constructor', 'es.iterator.map'],
});
`;

/** The path of the one tarball in `dir`. Another count means a failed pack, or a stale tarball of an earlier run. */
export function packedTarball(dir: string): string {
  const tarballs = readdirSync(dir).filter(file => file.endsWith('.tgz'));
  if (tarballs.length !== 1) {
    throw new Error(`Expected one tarball in ${dir}, found ${tarballs.length}`);
  }
  return path.join(dir, tarballs[0]!);
}

/**
 * Packs the built package, installs the tarball into an empty project and calls `resolvePolyfills` there. The tests
 * import `src/`, so only this check sees a file that `files` of `package.json` leaves out. Run it after `pnpm build`.
 * The argument is the directory to work in; it defaults to a new temporary one.
 */
export function main(argv: readonly string[]): void {
  const work = argv[0] ?? mkdtempSync(path.join(tmpdir(), 'compatgate-core-js-smoke-'));
  const packDir = path.join(work, 'pack');
  const project = path.join(work, 'project');
  mkdirSync(packDir, { recursive: true });
  mkdirSync(project, { recursive: true });

  execFileSync('pnpm', ['pack', '--pack-destination', packDir], { cwd: ROOT, stdio: 'inherit' });
  const tarball = packedTarball(packDir);

  writeFileSync(path.join(project, 'package.json'), `${JSON.stringify({ private: true, type: 'module' }, null, 2)}\n`);
  // No lifecycle scripts: the check needs the files of the package, not the code of its dependencies.
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', tarball], {
    cwd: project,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, ['--input-type=module', '--eval', CONSUMER], { cwd: project, stdio: 'inherit' });
  console.log(`The packed package answers from ${project}.`);
}

if (import.meta.main) {
  main(process.argv.slice(2));
}
