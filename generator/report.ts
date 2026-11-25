import type { Table } from '../src/table.ts';
import { compareVersions } from '../src/versions.ts';
import { isRecord, own } from './guards.ts';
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

/** A statement with `flags`, `prefix` or `alternative_name` describes support that unchanged code does not get. */
function isPlainStatement(item: unknown): item is Record<string, unknown> {
  return isRecord(item) && !['flags', 'prefix', 'alternative_name'].some(key => Object.hasOwn(item, key));
}

/**
 * `version_added` of the first plain support statement, as a plain version. `true`, `false`, `null` and `preview` say
 * nothing comparable; `≤79` is read as `79`, the latest version that it allows.
 */
function addedIn(support: unknown): string | undefined {
  const added = (Array.isArray(support) ? support : [support]).find(isPlainStatement)?.version_added;
  if (typeof added !== 'string') {
    return undefined;
  }
  const version = added.startsWith('≤') ? added.slice(1) : added;
  return VERSION.test(version) ? version : undefined;
}

function supportOf(bcd: object, id: string): Record<string, unknown> | undefined {
  let node: unknown = bcd;
  for (const key of [...id.split('.'), '__compat', 'support']) {
    node = isRecord(node) ? own(node, key) : undefined;
  }
  return isRecord(node) ? node : undefined;
}

function moduleDiscrepancies(
  feature: string,
  module: string,
  support: Record<string, unknown>,
  coreJs: CoreJs,
): Discrepancy[] {
  const targets = own(coreJs.data, module) ?? {};
  const result: Discrepancy[] = [];
  for (const [browser, bcdBrowser] of BROWSERS) {
    const native = own(targets, browser);
    const added = addedIn(own(support, bcdBrowser));
    if (native !== undefined && added !== undefined && compareVersions(native, added) < 0) {
      result.push({ feature, module, browser, coreJs: native, bcd: added });
    }
  }
  return result;
}

/**
 * Pairs of a feature and its own module where core-js trusts the native code in a version before BCD records the
 * feature. Such a pair may be wrong, but most cases are noise of the data, so the report lists them and does not fail.
 */
export function versionReport(table: Table, coreJs: CoreJs, bcd: object): Discrepancy[] {
  const result: Discrepancy[] = [];
  for (const [feature, row] of Object.entries(table.features)) {
    const support = supportOf(bcd, feature);
    if (support !== undefined) {
      for (const module of row.modules) {
        result.push(...moduleDiscrepancies(feature, module, support, coreJs));
      }
    }
  }
  return result.sort(
    (a, b) => compare(a.feature, b.feature) || compare(a.module, b.module) || compare(a.browser, b.browser),
  );
}
