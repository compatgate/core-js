import { createRequire } from 'node:module';
import { readTable } from './table.ts';
import { compareVersions } from './versions.ts';
import type { FeatureRow, Table } from './table.ts';

const require = createRequire(import.meta.url);
const compat = require('core-js-compat/compat.js') as typeof import('core-js-compat/compat.js');
const modulesByVersions = require('core-js-compat/modules-by-versions.json') as Record<string, readonly string[]>;

export interface ResolveOptions {
  /** Feature ids of `@mdn/browser-compat-data`. */
  features: readonly string[];
  /** A browserslist query or an array of queries; it must not be empty. */
  targets: string | readonly string[];
  /**
   * The version of core-js that the project installs, as `3.x` or `3.x.y`. A module that the targets need and that
   * this version lacks makes the answer `none` with `requires`. A version newer than the table of this package is
   * accepted, but the answers still come from the table and the `core-js-compat` of this package: update the package
   * after core-js to get the modules of the newer version.
   */
  coreJsVersion: string;
}

export type Resolution =
  | { status: 'polyfill'; modules: string[] }
  | { status: 'native' }
  | { status: 'none'; requires?: string };

const VERSION = /^(\d+)\.(\d+)(?:\.\d+)?$/;

const introducedIn = new Map<string, string>();
for (const [version, modules] of Object.entries(modulesByVersions)) {
  for (const name of modules) introducedIn.set(name, version);
}

function validateFeatures(features: unknown): void {
  if (!Array.isArray(features) || !features.every(feature => typeof feature === 'string')) {
    throw new TypeError('features must be an array of strings');
  }
}

function validateTargets(targets: unknown): void {
  const validTargets = Array.isArray(targets)
    ? targets.length > 0 && targets.every(target => typeof target === 'string' && target.trim() !== '')
    : typeof targets === 'string' && targets.trim() !== '';
  // Empty targets would make browserslist fall back to its defaults and give an answer for the wrong browsers.
  if (!validTargets)
    throw new TypeError('targets must be a non-empty string or a non-empty array of non-empty strings');
}

function validateCoreJsVersion(coreJsVersion: unknown): void {
  const match = typeof coreJsVersion === 'string' ? VERSION.exec(coreJsVersion) : null;
  // The module names of the table and the versions of `modules-by-versions.json` belong to core-js 3.
  if (match?.[1] !== '3') throw new TypeError('coreJsVersion must be a string like 3.x or 3.x.y');
}

/**
 * The newest core-js version that the modules need and `coreJsVersion` lacks. A module that the targets do not need is
 * not in `modules`, so its version does not matter. A needed dependency does: without it the polyfill loads and does
 * not work.
 */
function newestMissing(modules: readonly string[], coreJsVersion: string): string | undefined {
  const missing = modules.flatMap(name => {
    const since = introducedIn.get(name);
    return since !== undefined && compareVersions(since, coreJsVersion) > 0 ? [since] : [];
  });
  return missing.sort(compareVersions).at(-1);
}

function resolveRow(row: FeatureRow, needed: ReadonlySet<string>, coreJsVersion: string): Resolution {
  if (!row.modules.some(name => needed.has(name))) {
    // Dependencies do not decide: without a need for the polyfill they are not needed either.
    return { status: 'native' };
  }
  const own = new Set([...row.modules, ...row.dependencies]);
  const modules = [...needed].filter(name => own.has(name));
  const requires = newestMissing(modules, coreJsVersion);
  return requires === undefined ? { status: 'polyfill', modules } : { status: 'none', requires };
}

/** Same as `resolvePolyfills`, but takes the table as an argument so that tests can pass their own. */
export function resolveWithTable(table: Table, options: ResolveOptions): Map<string, Resolution> {
  validateFeatures(options.features);
  validateTargets(options.targets);
  validateCoreJsVersion(options.coreJsVersion);
  const { features, targets, coreJsVersion } = options;
  // No `version`: with it `compat()` drops the modules that the version lacks without a word, and a feature that needs
  // one would look native. The version check runs on the modules that the targets need.
  // One call without `modules`: core-js treats a string there as a prefix, so `es.map` would capture `es.map.group-by`.
  // The exact filter by the list keeps the order of `data.json` too.
  const needed = new Set(compat({ targets: targets as string | string[] }).list);
  const result = new Map<string, Resolution>();
  for (const id of features) {
    if (result.has(id)) continue;
    result.set(
      id,
      Object.hasOwn(table.features, id) ? resolveRow(table.features[id]!, needed, coreJsVersion) : { status: 'none' },
    );
  }
  return result;
}

/**
 * For each feature id: whether the targets need a polyfill and which core-js modules provide it, in the order of
 * core-js. Each answer orders its own modules; a list merged from several answers needs the order of
 * `core-js-compat/modules.json` again.
 */
export function resolvePolyfills(options: ResolveOptions): Map<string, Resolution> {
  return resolveWithTable(readTable(), options);
}
