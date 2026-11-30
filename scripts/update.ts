import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

export interface Manifest {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}

export interface Update {
  name: string;
  from: string;
  to: string;
}

/** An update and the group of `package.json` that it goes to. */
export interface PlannedUpdate extends Update {
  dev: boolean;
}

export type ReportLists = Pick<Report, 'discrepancies' | 'unresolvedReads'>;

/** The files that the update compares before and after its steps. */
export interface Snapshot {
  /** The text of `table.json`: every byte of it reaches consumers, the versions of the sources too. */
  table: string;
  /** `dependencies` of `package.json`. */
  dependencies: Record<string, string>;
  report: ReportLists;
}

/** The signature of `run`, so that a test can give `applyUpdates` a runner that starts no process. */
export type Runner = (command: string, args: string[]) => string | undefined;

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

const describeRow = (table: Table, id: string): string => {
  const row = table.features[id]!;
  return `modules ${listCode(row.modules)}; dependencies ${listCode(row.dependencies)}`;
};

const allEmpty = (...lists: (readonly unknown[])[]): boolean => lists.every(list => list.length === 0);

const section = (title: string, lines: readonly string[]): string[] => ['', `## ${title}`, '', ...lines];

/** A list under its own heading; an empty list gets no heading. */
const subsection = (title: string, items: readonly string[]): string[] =>
  items.length === 0 ? [] : ['', `### ${title}`, '', ...items];

function tableSection(before: Table, after: Table): string[] {
  const { added, removed, changed } = tableChanges(before, after);
  if (allEmpty(added, removed, changed)) {
    return section('Changes of the table', ['The rows of `table.json` did not change.']);
  }
  return section('Changes of the table', [
    `${added.length} ids added, ${removed.length} removed, ${changed.length} with other modules or dependencies.`,
    ...subsection(
      'Added',
      added.map(id => `- \`${id}\`: ${describeRow(after, id)}`),
    ),
    ...subsection(
      'Removed',
      removed.map(id => `- \`${id}\`: ${describeRow(before, id)}`),
    ),
    ...subsection(
      'Changed',
      changed.map(id => `- \`${id}\`: ${describeRow(before, id)} -> ${describeRow(after, id)}`),
    ),
  ]);
}

function warningsSection(before: ReportLists, after: ReportLists): string[] {
  const code = (warning: string): string => `- \`${warning}\``;
  const unresolvedReads = newWarnings(before.unresolvedReads, after.unresolvedReads).map(code);
  if (unresolvedReads.length === 0) {
    return section('New warnings of the dependency rule', ['No new warnings.']);
  }
  return section('New warnings of the dependency rule', [
    'The generator does not fail on these warnings, so decide on each one. A dependency that the rule misses lets a',
    'project load a polyfill that does not work.',
    ...subsection('Reads of a global with a name that the parser cannot compute', unresolvedReads),
  ]);
}

function discrepanciesSection(before: ReportLists, after: ReportLists): string[] {
  const added = newDiscrepancies(before.discrepancies, after.discrepancies);
  if (added.length === 0) {
    return section('New discrepancies between core-js and BCD', ['No new discrepancies.']);
  }
  return section('New discrepancies between core-js and BCD', [
    '| Feature | Module | Browser | core-js | BCD |',
    '| --- | --- | --- | --- | --- |',
    ...added.map(
      ({ feature, module, browser, coreJs, bcd }) =>
        `| \`${feature}\` | \`${module}\` | ${browser} | ${coreJs} | ${bcd} |`,
    ),
  ]);
}

function failureSection(failures: readonly string[]): string[] {
  if (failures.length === 0) {
    return [];
  }
  return section('Failure', [
    'A step failed, so the PR needs a decision: an entry in the lists of the generator, an exception in a test, or a fix.',
    'If `test/compatgate.test.ts` fails on new ids after `@mdn/browser-compat-data` moved ahead of `@compatgate/core`,',
    'wait for the next `@compatgate/core` release: its detector reads an older BCD snapshot.',
    '',
    FENCE,
    failures.join('\n\n'),
    FENCE,
  ]);
}

/** The description of the PR: what the update installed and what it changed in the table and the report. */
export function prBody(input: {
  updates: readonly Update[];
  before: Snapshot;
  after: Snapshot;
  failures: readonly string[];
}): string {
  const { before, after } = input;
  return [
    'Daily update of the data sources.',
    ...section(
      'Updated packages',
      input.updates.map(({ name, from, to }) => `- \`${name}\`: ${from} -> ${to}`),
    ),
    ...tableSection(JSON.parse(before.table) as Table, JSON.parse(after.table) as Table),
    ...warningsSection(before.report, after.report),
    ...discrepanciesSection(before.report, after.report),
    ...failureSection(input.failures),
    '',
    'Mark the PR ready for review to start CI: a PR of `GITHUB_TOKEN` starts no workflow.',
    '',
  ].join('\n');
}

/** The parts of a registry document that the choice needs: `time` and the names of `versions`. */
export interface Registry {
  time: Record<string, string>;
  versions: readonly string[];
}

/** The registry documents of the packages that the update follows. */
export interface Registries {
  coreJsCompat: Registry;
  coreJs: Registry;
  bcd: Registry;
  core: Registry;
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
  return (
    registry.versions
      // Prereleases are not an update for a pinned stable version.
      .filter(
        version => STABLE_VERSION.test(version) && isMatured(registry, version, now, minAgeMinutes) && accept(version),
      )
      .toSorted(compareVersions)
      .at(-1)
  );
}

const exact = (range: string): string => range.replace(/^[\^~]/, '');

/**
 * The updates to install: each followed package whose newest matured version is newer than the one in
 * `package.json`. `core-js` has the version of `core-js-compat`, so that version must be old enough for both, and
 * `core-js` moves only with `core-js-compat`.
 */
export function planUpdates(
  manifest: Manifest,
  registries: Registries,
  now: number,
  minAgeMinutes: number,
): PlannedUpdate[] {
  const current = { ...manifest.dependencies, ...manifest.devDependencies };
  const from = (name: string): string => exact(current[name] ?? '0.0.0');
  const update = (name: string, dev: boolean, to: string | undefined): PlannedUpdate[] =>
    to !== undefined && compareVersions(to, from(name)) > 0 ? [{ name, from: from(name), to, dev }] : [];
  const compat = update(
    'core-js-compat',
    false,
    newestMatured(registries.coreJsCompat, now, minAgeMinutes, version =>
      isMatured(registries.coreJs, version, now, minAgeMinutes),
    ),
  );
  return [
    ...compat,
    ...compat.map(({ to }) => ({ name: 'core-js', from: from('core-js'), to, dev: true })),
    ...update('@mdn/browser-compat-data', true, newestMatured(registries.bcd, now, minAgeMinutes)),
    ...update('@compatgate/core', true, newestMatured(registries.core, now, minAgeMinutes)),
  ];
}

/** The arguments of `pnpm add`: one command for `dependencies` and one for `devDependencies`, if each has updates. */
export function installCommands(updates: readonly PlannedUpdate[]): string[][] {
  return [false, true].flatMap(dev => {
    const specs = updates.filter(update => update.dev === dev).map(({ name, to }) => `${name}@${to}`);
    return specs.length === 0 ? [] : [['add', ...(dev ? ['--save-dev'] : []), '--save-exact', ...specs]];
  });
}

/**
 * `minimumReleaseAge` (minutes) of `pnpm-workspace.yaml`: the one place where this repository sets the age that pnpm
 * applies. pnpm has no command that prints its effective value, so the script reads the file and falls back to the
 * default of pnpm.
 */
export function readMinimumReleaseAge(workspaceYaml: string): number {
  const match = /^minimumReleaseAge:\s*(\d+)/m.exec(workspaceYaml);
  return match === null ? DEFAULT_RELEASE_AGE_MINUTES : Number(match[1]);
}

/**
 * Whether the update changes what a consumer gets, so that merging it needs a release. A failed install changes
 * nothing worth releasing. A failed generator or test needs a fix first: a merge with the change intent would release
 * a new `core-js-compat` with the old table. The `devDependencies` (`@compatgate/core`, BCD) reach consumers only
 * through the table: a release without a change of the table or `dependencies` would publish the same package again.
 */
export function needsRelease(failures: readonly string[], before: Snapshot, after: Snapshot): boolean {
  return (
    failures.length === 0 &&
    (after.table !== before.table || JSON.stringify(after.dependencies) !== JSON.stringify(before.dependencies))
  );
}

const failed = (failure: string | undefined): string[] => (failure === undefined ? [] : [failure]);

/** The changelog entry of an update: the packages and the count of the changed rows of the table. */
export function changeSummary(updates: readonly Update[], before: Snapshot, after: Snapshot): string {
  const packages = updates.map(({ name, from, to }) => `${name} ${from} -> ${to}`).join(' and ');
  const { added, removed, changed } = tableChanges(JSON.parse(before.table) as Table, JSON.parse(after.table) as Table);
  return (
    `Updates ${packages}. The table: ${added.length} ${added.length === 1 ? 'id' : 'ids'} added, ` +
    `${removed.length} removed, ${changed.length} changed.`
  );
}

/**
 * Installs, generates and tests; returns the failure texts. Every install runs, so that the PR shows each of their
 * failures. The generator needs the installed sources and the tests need the generated table, so each runs only
 * when everything before it passed.
 */
function runSteps(updates: readonly PlannedUpdate[], run: Runner): string[] {
  const failures = installCommands(updates).flatMap(args => failed(run('pnpm', args)));
  for (const args of [['run', 'generate'], ['test']]) {
    if (failures.length > 0) {
      return failures;
    }
    failures.push(...failed(run('pnpm', args)));
  }
  return failures;
}

/**
 * Runs the steps of the update and records a patch change intent when `needsRelease` allows: merging the PR then makes
 * the workflow Release open the PR of the new version and its changelog. A failed step does not stop the update: its
 * text goes into the description.
 */
export function applyUpdates(
  updates: readonly PlannedUpdate[],
  io: { run: Runner; snapshot: () => Snapshot },
): { before: Snapshot; after: Snapshot; failures: string[] } {
  const before = io.snapshot();
  const failures = runSteps(updates, io.run);
  const after = io.snapshot();
  if (needsRelease(failures, before, after)) {
    const summary = changeSummary(updates, before, after);
    failures.push(
      ...failed(io.run('pnpm', ['change', '@compatgate/core-js', '--bump', 'patch', '--summary', summary])),
    );
  }
  return { before, after, failures };
}

/**
 * Outside the working tree: the PR action commits every new file that it finds there. The runner gives each job a
 * temporary directory of its own; elsewhere a new directory under tmpdir keeps a fixed name in a shared directory,
 * which another user could prepare as a link, from being written.
 */
export function bodyPath(env: NodeJS.ProcessEnv): string {
  const dir = env['RUNNER_TEMP'] ?? mkdtempSync(path.join(tmpdir(), 'compatgate-core-js-update-'));
  return path.join(dir, 'update-pr-body.md');
}

export async function fetchRegistry(name: string): Promise<Registry> {
  const response = await fetch(`${REGISTRY}/${name.replaceAll('/', '%2F')}`);
  if (!response.ok) {
    throw new Error(`The registry answered ${response.status} for ${name}`);
  }
  const document = (await response.json()) as { time: Record<string, string>; versions: Record<string, unknown> };
  return { time: document.time, versions: Object.keys(document.versions) };
}

async function fetchRegistries(): Promise<Registries> {
  const [coreJsCompat, coreJs, bcd, core] = await Promise.all([
    fetchRegistry('core-js-compat'),
    fetchRegistry('core-js'),
    fetchRegistry('@mdn/browser-compat-data'),
    fetchRegistry('@compatgate/core'),
  ]);
  return { coreJsCompat, coreJs, bcd, core };
}

/** Runs a command in the repository; returns its failure text, or `undefined` on success. */
export function run(command: string, args: string[]): string | undefined {
  try {
    execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
    return undefined;
  } catch (error) {
    // A command that does not start has no output: `join` reads a missing stream as empty.
    const { stdout, stderr } = error as { stdout?: string | null; stderr?: string | null };
    const output = [stdout, stderr].join('').trim();
    // The end of the output holds the reason; the PR description has a size limit.
    return `\`${command} ${args.join(' ')}\` failed:\n${output.slice(-4000)}`;
  }
}

function readText(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8');
}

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
      return { discrepancies: [], unresolvedReads: [] };
    }
    throw error;
  }
  const { discrepancies, unresolvedReads } = JSON.parse(text) as ReportLists;
  return { discrepancies, unresolvedReads };
}

function snapshot(): Snapshot {
  return {
    table: readText('table.json'),
    dependencies: (JSON.parse(readText('package.json')) as Manifest).dependencies,
    report: readReport(path.join(ROOT, 'report.json')),
  };
}

/**
 * Updates the data sources, regenerates the table, writes the PR description and prints `updated=` and `body-path=`
 * for `$GITHUB_OUTPUT`. It has no test: it needs the registry and pnpm, so it keeps no decision of its own.
 */
export async function main(): Promise<void> {
  const updates = planUpdates(
    JSON.parse(readText('package.json')) as Manifest,
    await fetchRegistries(),
    Date.now(),
    readMinimumReleaseAge(readText('pnpm-workspace.yaml')),
  );
  if (updates.length === 0) {
    console.error('No new version is old enough to install.');
    console.log('updated=false');
    return;
  }
  const { before, after, failures } = applyUpdates(updates, { run, snapshot });
  const file = bodyPath(process.env);
  writeFileSync(file, prBody({ updates, before, after, failures }));
  console.log('updated=true');
  console.log(`body-path=${file}`);
}

if (import.meta.main) {
  await main();
}
