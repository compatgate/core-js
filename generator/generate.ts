import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson, generateTable, type Generation } from './build.ts';
import { bcdIds } from './ids.ts';
import { loadCoreJs } from './load.ts';
import { buildReport, type Report } from './report.ts';
import { GenerationError } from './errors.ts';
import type { CoreJs } from './types.ts';

const require = createRequire(import.meta.url);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** The data that a run reads. */
export interface Sources {
  coreJs: CoreJs;
  bcd: { __meta: { version: string } };
}

/** A generation either fails with its problems or gives the table and the report. */
export type Attempt = { problems: readonly string[] } | { generation: Generation; report: Report };

/** What a run prints and writes. A run with an error line fails. */
export interface Outcome {
  errors: string[];
  warnings: string[];
  log: string[];
  /** The files to write, by their names in the root. */
  writes: Array<[name: string, content: string]>;
}

function installed(): Sources {
  return { coreJs: loadCoreJs(), bcd: require('@mdn/browser-compat-data') as Sources['bcd'] };
}

/** A `GenerationError` lists what to fix in core-js or the lists; any other error is a bug and propagates. */
export function attempt({ coreJs, bcd }: Sources): Attempt {
  let generation: Generation;
  try {
    generation = generateTable(coreJs, { ids: bcdIds(bcd), version: bcd.__meta.version });
  } catch (error) {
    if (error instanceof GenerationError) {
      return { problems: error.problems };
    }
    throw error;
  }
  return { generation, report: buildReport(generation, coreJs, bcd) };
}

/**
 * Without `check` the run writes the files. With it, `read` gives the current content of a file or `undefined` for
 * a missing one, and each file that differs is an error.
 */
export function outcome(attempt: Attempt, check: boolean, read: (name: string) => string | undefined): Outcome {
  if ('problems' in attempt) {
    return {
      errors: [`The generation failed with ${attempt.problems.length} problems:`, ...indent(attempt.problems)],
      warnings: [],
      log: [],
      writes: [],
    };
  }
  const { generation, report } = attempt;
  const { table, freeIdentifiers, unresolvedReads } = generation;
  const files: Array<[string, string]> = [
    ['table.json', formatJson(table)],
    ['report.json', formatJson(report)],
  ];
  return {
    errors: check ? staleFiles(files, read) : [],
    warnings: [
      ...section('Bare reads of a global that a module in the entry defines', freeIdentifiers),
      ...section('Reads of a global with a name that the parser cannot compute', unresolvedReads),
    ],
    log: [
      `${Object.keys(table.features).length} features, ${report.discrepancies.length} version discrepancies ` +
        `between core-js and BCD, ${freeIdentifiers.length + unresolvedReads.length} warnings (see report.json).`,
    ],
    writes: check ? [] : files,
  };
}

function indent(lines: readonly string[]): string[] {
  return lines.map(line => `  ${line}`);
}

/** A heading with the count and the indented lines, or nothing for no lines. */
function section(heading: string, lines: readonly string[]): string[] {
  return lines.length === 0 ? [] : [`${heading} (${lines.length}):`, ...indent(lines)];
}

function staleFiles(files: ReadonlyArray<[string, string]>, read: (name: string) => string | undefined): string[] {
  return files.flatMap(([name, content]) => {
    const current = read(name);
    if (current === content) {
      return [];
    }
    return [
      `${name} ${current === undefined ? 'is missing' : 'is out of date'}: run pnpm generate and commit the result.`,
    ];
  });
}

/**
 * `pnpm generate` writes `table.json` and `report.json` into `root`. With `--check` it compares them with a fresh run
 * and fails on a difference, so CI catches a table that lags behind the installed core-js or BCD. `root` and `sources`
 * are parameters so that a test can check a directory and data of its own.
 */
export function main(argv: readonly string[], root: string = ROOT, sources: Sources = installed()): void {
  const result = outcome(attempt(sources), argv.includes('--check'), name => readText(path.join(root, name)));
  for (const line of result.warnings) {
    console.warn(line);
  }
  for (const line of result.log) {
    console.log(line);
  }
  for (const [name, content] of result.writes) {
    writeFileSync(path.join(root, name), content);
  }
  for (const line of result.errors) {
    console.error(line);
  }
  if (result.errors.length > 0) {
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2));
}
