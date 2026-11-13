import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson, generateTable } from './build.ts';
import { bcdIds } from './ids.ts';
import { loadCoreJs } from './load.ts';
import { versionReport, type Report } from './report.ts';
import { GenerationError } from './types.ts';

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

/**
 * `pnpm generate` writes `table.json` and `report.json` into `root`. With `--check` it compares them with a fresh run
 * and fails on a difference, so CI catches a table that lags behind the installed core-js or BCD. `root` is a parameter
 * so that a test can check a directory of its own.
 */
export function main(argv: readonly string[], root: string = ROOT): void {
  const check = argv.includes('--check');
  const bcd = require('@mdn/browser-compat-data') as { __meta: { version: string } };
  const coreJs = loadCoreJs();

  let generation;
  try {
    generation = generateTable(coreJs, { ids: bcdIds(bcd), version: bcd.__meta.version });
  } catch (error) {
    if (error instanceof GenerationError) {
      console.error(`The generation failed with ${error.problems.length} problems:`);
      for (const problem of error.problems) {
        console.error(`  ${problem}`);
      }
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const { table, freeIdentifiers, unresolvedReads } = generation;
  const report: Report = { coreJs: table.coreJs, bcd: table.bcd, discrepancies: versionReport(table, coreJs, bcd) };

  if (freeIdentifiers.length > 0) {
    console.warn(`Bare reads of a global that a module in the entry defines (${freeIdentifiers.length}):`);
    for (const warning of freeIdentifiers) {
      console.warn(`  ${warning}`);
    }
  }
  if (unresolvedReads.length > 0) {
    console.warn(`Reads of a global with a name that the parser cannot compute (${unresolvedReads.length}):`);
    for (const warning of unresolvedReads) {
      console.warn(`  ${warning}`);
    }
  }
  console.log(
    `${Object.keys(table.features).length} features, ${report.discrepancies.length} version discrepancies ` +
      'between core-js and BCD (see report.json).',
  );

  const outputs: Array<[string, string]> = [
    ['table.json', formatJson(table)],
    ['report.json', formatJson(report)],
  ];
  for (const [name, content] of outputs) {
    const file = path.join(root, name);
    if (!check) {
      writeFileSync(file, content);
      continue;
    }
    const current = readText(file);
    if (current !== content) {
      const state = current === undefined ? 'is missing' : 'is out of date';
      console.error(`${name} ${state}: run pnpm generate and commit the result.`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) {
  main(process.argv.slice(2));
}
