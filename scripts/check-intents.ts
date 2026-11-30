import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/**
 * Files that do not reach a project that installs the package. Every other changed file of the package needs a
 * decision about a release. `package.json` is compared by its fields instead: `devDependencies` and `scripts` stay
 * in the repository. The generator reaches the package only through `table.json`, which counts.
 */
const NOT_SHIPPED = [
  '.*',
  '.*/**',
  'test/**',
  'scripts/**',
  'generator/**',
  'report.json',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'AGENTS.md',
  'CLAUDE.md',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.test.json',
  'package.json',
];

/** The fields of a manifest that a project that installs the package sees. */
const CONSUMER_FIELDS = [
  'name',
  'type',
  'main',
  'module',
  'types',
  'typings',
  'exports',
  'imports',
  'bin',
  'files',
  'sideEffects',
  'engines',
  'os',
  'cpu',
  'dependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'optionalDependencies',
  'bundleDependencies',
];

type Manifest = Record<string, unknown>;

/** The package names of the front matter of a change intent: the lines `"<name>": <bump>`. */
export function parseIntent(text: string): string[] {
  const match = /^---\n([\s\S]*?)\n---/.exec(text);
  if (match === null) {
    return [];
  }
  return [...match[1]!.matchAll(/^\s*["']([^"']+)["']\s*:/gm)].map(entry => entry[1]!);
}

/** Whether the change of a manifest reaches a project; a package that the base lacks is new. */
export function consumerFieldsChanged(base: Manifest | undefined, head: Manifest): boolean {
  return (
    base === undefined || CONSUMER_FIELDS.some(field => JSON.stringify(base[field]) !== JSON.stringify(head[field]))
  );
}

/** The changed packages that neither an intent of the PR nor a new version (the version PR) covers, sorted. */
export function missingIntents(input: {
  changed: Iterable<string>;
  intents: ReadonlySet<string>;
  versioned: ReadonlySet<string>;
}): string[] {
  return [...new Set(input.changed)].filter(name => !input.intents.has(name) && !input.versioned.has(name)).toSorted();
}

const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

interface Project {
  name: string;
  path: string;
  version: string;
  private?: boolean;
}

function projects(...filter: string[]): Project[] {
  const output = execFileSync('pnpm', ['ls', '-r', '--depth', '-1', '--json', ...filter], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return (JSON.parse(output) as Project[]).filter(project => project.private !== true);
}

function baseManifest(base: string, project: Project): Manifest | undefined {
  const file = path.relative(ROOT, path.join(project.path, 'package.json')).split(path.sep).join('/');
  try {
    return JSON.parse(git('show', `${base}:${file}`)) as Manifest;
  } catch {
    return undefined;
  }
}

/**
 * Fails a PR that changes what a project gets from a published package without a change intent for it. An intent
 * `none` records that the change needs no release. The argument is the branch that the PR targets, such as
 * `origin/main`; the comparison starts at the point where the PR branched off it.
 */
export function main(argv: readonly string[]): number {
  const [target = 'origin/main'] = argv;
  const base = git('merge-base', target, 'HEAD').trim();
  const changed = projects(
    '--filter',
    `[${base}]`,
    ...NOT_SHIPPED.flatMap(glob => ['--changed-files-ignore-pattern', glob]),
  ).map(project => project.name);
  const versioned = new Set<string>();
  for (const project of projects()) {
    const before = baseManifest(base, project);
    const after = JSON.parse(readFileSync(path.join(project.path, 'package.json'), 'utf8')) as Manifest;
    if (consumerFieldsChanged(before, after)) {
      changed.push(project.name);
    }
    if (before !== undefined && before['version'] !== after['version']) {
      versioned.add(project.name);
    }
  }
  const added = git('diff', '--name-only', '--diff-filter=A', `${base}...HEAD`, '--', '.changeset/*.md')
    .split('\n')
    .filter(file => file !== '' && file !== '.changeset/README.md');
  const intents = new Set(added.flatMap(file => parseIntent(readFileSync(path.join(ROOT, file), 'utf8'))));
  const missing = missingIntents({ changed, intents, versioned });
  if (missing.length === 0) {
    console.log('Every changed package has a change intent.');
    return 0;
  }
  console.error(
    `These packages change what a project gets, and this PR has no change intent for them: ${missing.join(', ')}.\n` +
      'Run `pnpm change <package>` and commit the file in .changeset/. For a change that needs no release, ' +
      'record `pnpm change <package> --bump none`.',
  );
  return 1;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
