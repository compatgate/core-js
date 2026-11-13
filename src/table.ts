import { readFileSync } from 'node:fs';

// The generator keeps its own copy of these types: `src` is compiled alone into `dist`, so it cannot import `generator/`.
export interface FeatureRow {
  entry: string;
  /** The core-js modules that the feature owns. */
  modules: readonly string[];
  /** The modules that the owned ones need to work. */
  dependencies: readonly string[];
}

export interface Table {
  coreJs: string;
  bcd: string;
  features: Readonly<Record<string, FeatureRow>>;
}

let cached: Table | undefined;

/** The path is relative to this file and holds for both `src/` and `dist/`. */
export function readTable(): Table {
  cached ??= JSON.parse(readFileSync(new URL('../table.json', import.meta.url), 'utf8')) as Table;
  return cached;
}
