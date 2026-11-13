import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, type Discrepancy } from '../generator/report.ts';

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

/** Plain text of fenced code needs a fence longer than any run of backticks inside it. */
const FENCE = '`````';

export function prBody(input: { updates: Update[]; added: Discrepancy[]; failure?: string }): string {
  const lines = ['Daily update of the data sources.', '', '## Updated packages', ''];
  for (const { name, from, to } of input.updates) {
    lines.push(`- \`${name}\`: ${from} -> ${to}`);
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
 * nothing worth releasing. The `devDependencies` (`@compatgate/core`, BCD) reach consumers only through the table:
 * a version bump without a change of the table or `dependencies` would release the same package again.
 */
export function shouldBumpVersion(input: {
  installed: boolean;
  tableChanged: boolean;
  dependenciesChanged: boolean;
}): boolean {
  return input.installed && (input.tableChanged || input.dependenciesChanged);
}

async function fetchRegistry(name: string): Promise<Registry> {
  const response = await fetch(`${REGISTRY}/${name.replace('/', '%2F')}`);
  if (!response.ok) {
    throw new Error(`The registry answered ${response.status} for ${name}`);
  }
  const document = (await response.json()) as { time: Record<string, string>; versions: Record<string, unknown> };
  return { time: document.time, versions: Object.keys(document.versions) };
}

/** Runs a command; returns its failure text, or `undefined` on success. */
function run(command: string, args: string[]): string | undefined {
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

/**
 * The discrepancies of a report file. A missing file means a first run and gives none; a malformed file throws,
 * because an empty list would make every old discrepancy look new.
 */
export function readDiscrepancies(file: string): Discrepancy[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return (JSON.parse(text) as { discrepancies: Discrepancy[] }).discrepancies;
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
  const before = readDiscrepancies(reportFile);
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
  if (installed && record(run('pnpm', ['run', 'generate']))) {
    record(run('pnpm', ['test']));
  }
  // The version of `main`, then one patch: a rerun from the same `main` gives the same version.
  const bump = shouldBumpVersion({
    installed,
    tableChanged: readText('table.json') !== tableBefore,
    dependenciesChanged: JSON.stringify(readJson<Manifest>('package.json').dependencies) !== dependenciesBefore,
  });
  if (bump) {
    record(run('npm', ['version', 'patch', '--no-git-tag-version', '--ignore-scripts']));
  }

  const body = prBody({
    updates,
    added: newDiscrepancies(before, readDiscrepancies(reportFile)),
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
