import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Discrepancy, Report } from '../generator/report.ts';
import type { FeatureRow, Table } from '../src/table.ts';
import { compareVersions } from '../src/versions.ts';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REGISTRY = 'https://registry.npmjs.org';
/** The default of pnpm 12: it refused a version published 19 hours earlier. A repository can raise it. */
const DEFAULT_RELEASE_AGE_MINUTES = 1440;
const STABLE_VERSION = /^\d+\.\d+\.\d+$/;

interface Manifest {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}

export interface Update {
  name: string;
  from: string;
  to: string;
}

const key = (item: Discrepancy): string =>
  JSON.stringify([item.feature, item.module, item.browser, item.coreJs, item.bcd]);

/** The entries of `after` that `before` does not have: the PR reports only what the update changed. */
export function newDiscrepancies(before: Discrepancy[], after: Discrepancy[]): Discrepancy[] {
  const known = new Set(before.map(key));
  return after.filter(item => !known.has(key(item)));
}

/** The entries of `after` that `before` does not have, for the warning lists of `report.json`. */
export function newWarnings(before: readonly string[], after: readonly string[]): string[] {
  const known = new Set(before);
  return after.filter(item => !known.has(item));
}

/** The warnings of `report.json` that the update added. */
export interface Warnings {
  freeIdentifiers: string[];
  unresolvedReads: string[];
}

export interface TableChanges {
  added: string[];
  removed: string[];
  /** Ids in both tables whose modules or dependencies differ. */
  changed: string[];
}

const sameRow = (a: FeatureRow, b: FeatureRow): boolean =>
  JSON.stringify([a.modules, a.dependencies]) === JSON.stringify([b.modules, b.dependencies]);

/**
 * The ids of the table that the update added, removed or changed. `table.json` is collapsed in the diff of a PR, so
 * the description shows these instead. Each list keeps the order of the table.
 */
export function tableChanges(before: Table, after: Table): TableChanges {
  const added: string[] = [];
  const changed: string[] = [];
  for (const [id, row] of Object.entries(after.features)) {
    if (!Object.hasOwn(before.features, id)) {
      added.push(id);
    } else if (!sameRow(before.features[id]!, row)) {
      changed.push(id);
    }
  }
  const removed = Object.keys(before.features).filter(id => !Object.hasOwn(after.features, id));
  return { added, removed, changed };
}

/** Plain text of fenced code needs a fence longer than any run of backticks inside it. */
const FENCE = '`````';

const listCode = (names: readonly string[]): string =>
  names.length === 0 ? 'none' : names.map(name => `\`${name}\``).join(', ');

const describeRow = (row: FeatureRow): string =>
  `modules ${listCode(row.modules)}; dependencies ${listCode(row.dependencies)}`;

export function prBody(input: {
  updates: Update[];
  added: Discrepancy[];
  warnings: Warnings;
  table: { before: Table; after: Table };
  failure?: string;
}): string {
  const lines = ['Daily update of the data sources.', '', '## Updated packages', ''];
  for (const { name, from, to } of input.updates) {
    lines.push(`- \`${name}\`: ${from} -> ${to}`);
  }

  const { before, after } = input.table;
  const changes = tableChanges(before, after);
  lines.push('', '## Changes of the table', '');
  if (changes.added.length + changes.removed.length + changes.changed.length === 0) {
    lines.push('The rows of `table.json` did not change.');
  } else {
    lines.push(
      `${changes.added.length} ids added, ${changes.removed.length} removed, ${changes.changed.length} with other ` +
        'modules or dependencies.',
    );
    if (changes.added.length > 0) {
      lines.push('', '### Added', '');
      for (const id of changes.added) {
        lines.push(`- \`${id}\`: ${describeRow(after.features[id]!)}`);
      }
    }
    if (changes.removed.length > 0) {
      lines.push('', '### Removed', '');
      for (const id of changes.removed) {
        lines.push(`- \`${id}\`: ${describeRow(before.features[id]!)}`);
      }
    }
    if (changes.changed.length > 0) {
      lines.push('', '### Changed', '');
      for (const id of changes.changed) {
        lines.push(`- \`${id}\`: ${describeRow(before.features[id]!)} -> ${describeRow(after.features[id]!)}`);
      }
    }
  }

  lines.push('', '## New warnings of the dependency rule', '');
  const { freeIdentifiers, unresolvedReads } = input.warnings;
  if (freeIdentifiers.length + unresolvedReads.length === 0) {
    lines.push('No new warnings.');
  } else {
    lines.push(
      'The generator does not fail on these warnings, so decide on each one. A dependency that the rule misses lets a',
      'project load a polyfill that does not work.',
    );
    if (freeIdentifiers.length > 0) {
      lines.push('', '### Bare reads of a global that a module in the entry defines', '');
      for (const warning of freeIdentifiers) {
        lines.push(`- \`${warning}\``);
      }
    }
    if (unresolvedReads.length > 0) {
      lines.push('', '### Reads of a global with a name that the parser cannot compute', '');
      for (const warning of unresolvedReads) {
        lines.push(`- \`${warning}\``);
      }
    }
  }

  lines.push('', '## New discrepancies between core-js and BCD', '');
  if (input.added.length === 0) {
    lines.push('No new discrepancies.');
  } else {
    lines.push('| Feature | Module | Browser | core-js | BCD |', '| --- | --- | --- | --- | --- |');
    for (const { feature, module, browser, coreJs, bcd } of input.added) {
      lines.push(`| \`${feature}\` | \`${module}\` | ${browser} | ${coreJs} | ${bcd} |`);
    }
  }
  if (input.failure !== undefined) {
    lines.push(
      '',
      '## Failure',
      '',
      'A step failed, so the PR needs a decision: an entry in the lists of the generator, an exception in a test, or a fix.',
      'If `test/compatgate.test.ts` fails on new ids after `@mdn/browser-compat-data` moved ahead of `@compatgate/core`,',
      'wait for the next `@compatgate/core` release: its detector reads an older BCD snapshot.',
      '',
      FENCE,
      input.failure,
      FENCE,
    );
  }
  lines.push('', 'Mark the PR ready for review to start CI: a PR of `GITHUB_TOKEN` starts no workflow.', '');
  return lines.join('\n');
}

/** The parts of a registry document that the choice needs: `time` and the names of `versions`. */
export interface Registry {
  time: Record<string, string>;
  versions: readonly string[];
}

/** Whether `version` is published and at least `minAgeMinutes` old. */
export function isMatured(registry: Registry, version: string, now: number, minAgeMinutes: number): boolean {
  const published = registry.time[version];
  return (
    published !== undefined &&
    registry.versions.includes(version) &&
    now - Date.parse(published) >= minAgeMinutes * 60_000
  );
}

/**
 * The newest stable version that is at least `minAgeMinutes` old, and that `accept` allows. pnpm refuses a younger
 * version, so a younger one would fail the job every day. `time` keeps unpublished versions, so a version must be in
 * `versions` too: pnpm cannot install one that the registry no longer serves.
 */
export function newestMatured(
  registry: Registry,
  now: number,
  minAgeMinutes: number,
  accept: (version: string) => boolean = () => true,
): string | undefined {
  let best: string | undefined;
  for (const version of registry.versions) {
    // Prereleases are not an update for a pinned stable version.
    if (!STABLE_VERSION.test(version) || !isMatured(registry, version, now, minAgeMinutes) || !accept(version)) {
      continue;
    }
    if (best === undefined || compareVersions(version, best) > 0) {
      best = version;
    }
  }
  return best;
}

/**
 * `minimumReleaseAge` (minutes) of `pnpm-workspace.yaml`: the one place where this repository sets the age that pnpm
 * applies. pnpm has no command that prints its effective value, so the script reads the file and falls back to the
 * default of pnpm.
 */
export function readMinimumReleaseAge(workspaceYaml: string): number {
  const match = /^minimumReleaseAge:\s*(\d+)/m.exec(workspaceYaml);
  return match?.[1] === undefined ? DEFAULT_RELEASE_AGE_MINUTES : Number(match[1]);
}

/**
 * Whether the update changes what a consumer gets, so that merging it needs a new version. A failed install changes
 * nothing worth releasing. A failed generator or test needs a fix first: a merge with the bump would release a new
 * `core-js-compat` with the old table. The `devDependencies` (`@compatgate/core`, BCD) reach consumers only through
 * the table: a version bump without a change of the table or `dependencies` would release the same package again.
 */
export function shouldBumpVersion(input: {
  installed: boolean;
  generated: boolean;
  tested: boolean;
  tableChanged: boolean;
  dependenciesChanged: boolean;
}): boolean {
  return input.installed && input.generated && input.tested && (input.tableChanged || input.dependenciesChanged);
}

export async function fetchRegistry(name: string): Promise<Registry> {
  const response = await fetch(`${REGISTRY}/${name.replace('/', '%2F')}`);
  if (!response.ok) {
    throw new Error(`The registry answered ${response.status} for ${name}`);
  }
  const document = (await response.json()) as { time: Record<string, string>; versions: Record<string, unknown> };
  return { time: document.time, versions: Object.keys(document.versions) };
}

/** Runs a command; returns its failure text, or `undefined` on success. */
export function run(command: string, args: string[]): string | undefined {
  try {
    execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
    return undefined;
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    const output = `${stdout ?? ''}${stderr ?? ''}`.trim();
    // The end of the output holds the reason; the PR description has a size limit.
    return `\`${command} ${args.join(' ')}\` failed:\n${output.slice(-4000)}`;
  }
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')) as T;
}

export type ReportLists = Pick<Report, 'discrepancies' | 'freeIdentifiers' | 'unresolvedReads'>;

/**
 * The lists of a report file. A missing file means a first run and gives empty lists; a malformed file throws,
 * because an empty list would make every old entry look new.
 */
export function readReport(file: string): ReportLists {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { discrepancies: [], freeIdentifiers: [], unresolvedReads: [] };
    }
    throw error;
  }
  const { discrepancies, freeIdentifiers, unresolvedReads } = JSON.parse(text) as ReportLists;
  return { discrepancies, freeIdentifiers, unresolvedReads };
}

function readText(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8');
}

const exact = (range: string): string => range.replace(/^[\^~]/, '');

/**
 * Updates the data sources, regenerates the table, writes the PR description and prints `updated=` and `body-path=`
 * for `$GITHUB_OUTPUT`. A failed step does not stop the script: its text goes into the description.
 */
export async function main(): Promise<void> {
  const manifest = readJson<Manifest>('package.json');
  const dependenciesBefore = JSON.stringify(manifest.dependencies);
  const age = readMinimumReleaseAge(readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8'));
  const now = Date.now();

  const [compatTime, coreJsTime, bcdTime, coreTime] = await Promise.all([
    fetchRegistry('core-js-compat'),
    fetchRegistry('core-js'),
    fetchRegistry('@mdn/browser-compat-data'),
    fetchRegistry('@compatgate/core'),
  ]);

  const current = { ...manifest.dependencies, ...manifest.devDependencies };
  const targets: { name: string; dev: boolean; to: string | undefined }[] = [
    // `core-js` has the version of `core-js-compat`, so the version must be old enough for both.
    {
      name: 'core-js-compat',
      dev: false,
      to: newestMatured(compatTime, now, age, version => isMatured(coreJsTime, version, now, age)),
    },
    { name: '@mdn/browser-compat-data', dev: true, to: newestMatured(bcdTime, now, age) },
    { name: '@compatgate/core', dev: true, to: newestMatured(coreTime, now, age) },
  ];

  const updates: (Update & { dev: boolean })[] = [];
  for (const { name, dev, to } of targets) {
    const from = exact(current[name] ?? '0.0.0');
    if (to !== undefined && compareVersions(to, from) > 0) {
      updates.push({ name, from, to, dev });
      if (name === 'core-js-compat') {
        updates.push({ name: 'core-js', from: exact(current['core-js'] ?? '0.0.0'), to, dev: true });
      }
    }
  }

  if (updates.length === 0) {
    console.error('No new version is old enough to install.');
    console.log('updated=false');
    return;
  }

  const reportFile = path.join(ROOT, 'report.json');
  const before = readReport(reportFile);
  const tableBefore = readText('table.json');
  const failures: string[] = [];
  const record = (failure: string | undefined): boolean => {
    if (failure !== undefined) {
      failures.push(failure);
    }
    return failure === undefined;
  };

  const specs = (dev: boolean): string[] =>
    updates.filter(update => update.dev === dev).map(({ name, to }) => `${name}@${to}`);
  let installed = true;
  for (const dev of [false, true]) {
    if (specs(dev).length > 0) {
      installed =
        record(run('pnpm', ['add', ...(dev ? ['--save-dev'] : []), '--save-exact', ...specs(dev)])) && installed;
    }
  }
  const generated = installed && record(run('pnpm', ['run', 'generate']));
  const tested = generated && record(run('pnpm', ['test']));
  const tableAfter = readText('table.json');
  // The version of `main`, then one patch: a rerun from the same `main` gives the same version.
  const bump = shouldBumpVersion({
    installed,
    generated,
    tested,
    tableChanged: tableAfter !== tableBefore,
    dependenciesChanged: JSON.stringify(readJson<Manifest>('package.json').dependencies) !== dependenciesBefore,
  });
  if (bump) {
    record(run('npm', ['version', 'patch', '--no-git-tag-version', '--ignore-scripts']));
  }

  const after = readReport(reportFile);
  const body = prBody({
    updates,
    added: newDiscrepancies(before.discrepancies, after.discrepancies),
    warnings: {
      freeIdentifiers: newWarnings(before.freeIdentifiers, after.freeIdentifiers),
      unresolvedReads: newWarnings(before.unresolvedReads, after.unresolvedReads),
    },
    table: { before: JSON.parse(tableBefore) as Table, after: JSON.parse(tableAfter) as Table },
    ...(failures.length > 0 ? { failure: failures.join('\n\n') } : {}),
  });
  // Outside the working tree: the PR action commits every new file that it finds there.
  const bodyPath = path.join(process.env['RUNNER_TEMP'] ?? tmpdir(), 'update-pr-body.md');
  writeFileSync(bodyPath, body);
  console.log('updated=true');
  console.log(`body-path=${bodyPath}`);
}

if (import.meta.main) {
  await main();
}
