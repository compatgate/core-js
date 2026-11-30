import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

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

export interface SmokeOptions {
  /** The directory to work in; a new temporary one when absent. */
  work: string | undefined;
  /** A version on npm to install instead of the tarball of the repository: the check after a release. */
  version: string | undefined;
  /**
   * The Node that runs the consumer, by default this one: CI checks the lowest version of `engines`, which cannot run
   * this file.
   */
  node: string;
}

export function smokeOptions(argv: readonly string[]): SmokeOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { version: { type: 'string' }, node: { type: 'string' } },
    allowPositionals: true,
  });
  return { work: positionals[0], version: values.version, node: values.node ?? process.execPath };
}

const ATTEMPTS = 30;
const PAUSE_MS = 20_000;

/**
 * Waits until the registry serves the version. npm answers a publish before the version is available: the first
 * release took several minutes, and an install in that time fails with a 404.
 */
export async function waitForVersion(
  version: string,
  io: { fetch: (url: string) => Promise<Response>; sleep: (ms: number) => Promise<void> },
): Promise<void> {
  const url = `https://registry.npmjs.org/@compatgate%2fcore-js/${version}`;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if ((await io.fetch(url)).ok) {
      return;
    }
    if (attempt < ATTEMPTS) {
      await io.sleep(PAUSE_MS);
    }
  }
  throw new Error(`@compatgate/core-js@${version} is not on npm after ${ATTEMPTS} attempts`);
}

/** The package to install: the given version from npm, or the tarball of the built repository. */
async function packageSpec(options: SmokeOptions, work: string): Promise<string> {
  if (options.version !== undefined) {
    await waitForVersion(options.version, {
      fetch: url => fetch(url),
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    });
    return `@compatgate/core-js@${options.version}`;
  }
  const packDir = path.join(work, 'pack');
  mkdirSync(packDir, { recursive: true });
  execFileSync('pnpm', ['pack', '--pack-destination', packDir], { cwd: ROOT, stdio: 'inherit' });
  return packedTarball(packDir);
}

/**
 * Installs the package into an empty project and calls `resolvePolyfills` there: the tarball of the built repository
 * (run it after `pnpm build`), or with `--version` the release on npm. The tests import `src/`, so only this check
 * sees a file that `files` of `package.json` leaves out. `--node` runs the consumer with another Node.
 */
export async function main(argv: readonly string[]): Promise<void> {
  const options = smokeOptions(argv);
  const work = options.work ?? mkdtempSync(path.join(tmpdir(), 'compatgate-core-js-smoke-'));
  const project = path.join(work, 'project');
  mkdirSync(project, { recursive: true });
  const spec = await packageSpec(options, work);

  writeFileSync(path.join(project, 'package.json'), `${JSON.stringify({ private: true, type: 'module' }, null, 2)}\n`);
  // No lifecycle scripts: the check needs the files of the package, not the code of its dependencies.
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', spec], {
    cwd: project,
    stdio: 'inherit',
  });
  const { node } = options;
  execFileSync(node, ['--input-type=module', '--eval', CONSUMER], { cwd: project, stdio: 'inherit' });
  console.log(`${spec} answers from ${project} on Node ${execFileSync(node, ['--version']).toString().trim()}.`);
}

if (import.meta.main) {
  await main(process.argv.slice(2));
}
