import type { Table } from '../src/table.ts';
import type { CoreJs } from './types.ts';

export interface Discrepancy {
  feature: string;
  module: string;
  /** The browser as `core-js-compat` names it. */
  browser: string;
  coreJs: string;
  bcd: string;
}

export interface Report {
  coreJs: string;
  bcd: string;
  discrepancies: Discrepancy[];
  /**
   * The warnings of the dependency rule. They do not fail the generation, so the file keeps them where the daily
   * update can compare them and show the new ones in its PR.
   */
  freeIdentifiers: string[];
  unresolvedReads: string[];
}

/** `<` on strings compares UTF-16 code units, so the order does not depend on the locale. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The content of `report.json`. The warnings are sorted: the generator finds them in the order of `data.json`, which
 * a new module would shift, and a sorted list gives a stable file.
 */
export function buildReport(
  generation: { table: Table; freeIdentifiers: readonly string[]; unresolvedReads: readonly string[] },
  coreJs: CoreJs,
  bcd: object,
): Report {
  const { table } = generation;
  return {
    coreJs: table.coreJs,
    bcd: table.bcd,
    discrepancies: versionReport(table, coreJs, bcd),
    freeIdentifiers: [...generation.freeIdentifiers].sort(compare),
    unresolvedReads: [...generation.unresolvedReads].sort(compare),
  };
}

/** Browser names of `core-js-compat` and of BCD for the same browser. */
const BROWSERS: ReadonlyArray<readonly [coreJs: string, bcd: string]> = [
  ['android', 'webview_android'],
  ['chrome', 'chrome'],
  ['chrome-android', 'chrome_android'],
  ['edge', 'edge'],
  ['firefox', 'firefox'],
  ['firefox-android', 'firefox_android'],
  ['ios', 'safari_ios'],
  ['opera', 'opera'],
  ['safari', 'safari'],
  ['samsung', 'samsunginternet_android'],
];

const VERSION = /^\d+(?:\.\d+)*$/;

/** Compares dotted versions part by part as numbers; a missing part is 0. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/**
 * `version_added` of the first plain support statement, as a plain version. A statement with `flags`, `prefix` or
 * `alternative_name` describes support that unchanged code does not get, so it does not count. `true`, `false`,
 * `null` and `preview` say nothing comparable; `≤79` is read as `79`, the latest version that it allows.
 */
function addedIn(support: unknown): string | undefined {
  const statements: unknown[] = Array.isArray(support) ? support : [support];
  const statement = statements.find(
    item =>
      typeof item === 'object' &&
      item !== null &&
      !Object.hasOwn(item, 'flags') &&
      !Object.hasOwn(item, 'prefix') &&
      !Object.hasOwn(item, 'alternative_name'),
  );
  if (statement === undefined) {
    return undefined;
  }
  const added = (statement as { version_added?: unknown }).version_added;
  if (typeof added !== 'string') {
    return undefined;
  }
  const version = added.startsWith('≤') ? added.slice(1) : added;
  return VERSION.test(version) ? version : undefined;
}

function supportOf(bcd: object, id: string): Record<string, unknown> | undefined {
  let node: unknown = bcd;
  for (const key of [...id.split('.'), '__compat', 'support']) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key)) {
      return undefined;
    }
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === 'object' && node !== null ? (node as Record<string, unknown>) : undefined;
}

/**
 * Pairs of a feature and its own module where core-js trusts the native code in a version before BCD records the
 * feature. Such a pair may be wrong, but most cases are noise of the data, so the report lists them and does not fail.
 */
export function versionReport(table: Table, coreJs: CoreJs, bcd: object): Discrepancy[] {
  const result: Discrepancy[] = [];
  for (const [feature, row] of Object.entries(table.features)) {
    const support = supportOf(bcd, feature);
    if (support === undefined) {
      continue;
    }
    for (const module of row.modules) {
      const targets = Object.hasOwn(coreJs.data, module) ? coreJs.data[module]! : {};
      for (const [browser, bcdBrowser] of BROWSERS) {
        const native = Object.hasOwn(targets, browser) ? targets[browser] : undefined;
        const added = Object.hasOwn(support, bcdBrowser) ? addedIn(support[bcdBrowser]) : undefined;
        if (native !== undefined && added !== undefined && compareVersions(native, added) < 0) {
          result.push({ feature, module, browser, coreJs: native, bcd: added });
        }
      }
    }
  }
  return result.sort(
    (a, b) => compare(a.feature, b.feature) || compare(a.module, b.module) || compare(a.browser, b.browser),
  );
}
