import { createRequire } from 'node:module';
import { readTable } from './table.ts';
import type { Table } from './table.ts';

const require = createRequire(import.meta.url);
const compat = require('core-js-compat/compat.js') as typeof import('core-js-compat/compat.js');
const modulesByVersions = require('core-js-compat/modules-by-versions.json') as Record<string, readonly string[]>;

export interface ResolveOptions {
  features: readonly string[];
  targets: string | readonly string[];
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

/** Parts are compared as numbers: as strings `3.9` would be greater than `3.47`. */
function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function validate(options: ResolveOptions): void {
  if (!Array.isArray(options.features) || !options.features.every(feature => typeof feature === 'string')) {
    throw new TypeError('features must be an array of strings');
  }
  const { targets } = options;
  const validTargets = Array.isArray(targets)
    ? targets.length > 0 && targets.every(target => typeof target === 'string' && target.trim() !== '')
    : typeof targets === 'string' && targets.trim() !== '';
  // Empty targets would make browserslist fall back to its defaults and give an answer for the wrong browsers.
  if (!validTargets)
    throw new TypeError('targets must be a non-empty string or a non-empty array of non-empty strings');
  const match = typeof options.coreJsVersion === 'string' ? VERSION.exec(options.coreJsVersion) : null;
  // `compat()` throws a RangeError about its own supported range for other majors, so the check is made here.
  if (match?.[1] !== '3') throw new TypeError('coreJsVersion must be a string like 3.x or 3.x.y');
}

/** Same as `resolvePolyfills`, but takes the table as an argument so that tests can pass their own. */
export function resolveWithTable(table: Table, options: ResolveOptions): Map<string, Resolution> {
  validate(options);
  const { features, targets, coreJsVersion } = options;
  // One call without `modules`: core-js treats a string there as a prefix, so `es.map` would capture `es.map.group-by`.
  // The exact filter by the list keeps the order of `data.json` too.
  const needed = new Set(compat({ targets: targets as string | string[], version: coreJsVersion }).list);
  const result = new Map<string, Resolution>();

  for (const id of features) {
    if (result.has(id)) continue;
    if (!Object.hasOwn(table.features, id)) {
      result.set(id, { status: 'none' });
      continue;
    }
    const row = table.features[id]!;
    const all = [...row.modules, ...row.dependencies];
    // `compat()` drops modules that the version lacks without a word, so the feature would look supported.
    let requires: string | undefined;
    for (const name of all) {
      const since = introducedIn.get(name);
      if (since !== undefined && compareVersions(since, coreJsVersion) > 0) {
        if (requires === undefined || compareVersions(since, requires) > 0) requires = since;
      }
    }
    if (requires !== undefined) {
      result.set(id, { status: 'none', requires });
    } else if (!row.modules.some(name => needed.has(name))) {
      // Dependencies do not decide: without a need for the polyfill they are not needed either.
      result.set(id, { status: 'native' });
    } else {
      const own = new Set(all);
      result.set(id, { status: 'polyfill', modules: [...needed].filter(name => own.has(name)) });
    }
  }
  return result;
}

export function resolvePolyfills(options: ResolveOptions): Map<string, Resolution> {
  return resolveWithTable(readTable(), options);
}
