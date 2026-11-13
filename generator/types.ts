export type Triple =
  | { kind: 'global'; name: string }
  | { kind: 'static'; object: string; member: string }
  | { kind: 'proto'; object: string; member: string };

export function formatTriple(triple: Triple): string {
  switch (triple.kind) {
    case 'global':
      return triple.name;
    case 'static':
      return `${triple.object}.${triple.member}`;
    case 'proto':
      return `${triple.object}.prototype.${triple.member}`;
  }
}

export interface CoreJs {
  /** The directory of the core-js package: it holds `modules/` and `internals/`. */
  root: string;
  version: string;
  /** Keys of `data.json`, only `es.*` and `web.*`, in the order of `data.json`. */
  modules: readonly string[];
  /** `data.json` without the `esnext.*` modules. */
  data: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** `entries.json`: the modules that each entry point pulls in. */
  entries: Readonly<Record<string, readonly string[]>>;
}

export interface Entry {
  path: string;
  modules: readonly string[];
}

// The shape of `table.json` is defined in `src`, which `dist/` is built from; the generator writes the same shape.
export type { FeatureRow, Table } from '../src/table.ts';

export class GenerationError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.join('\n'));
    this.name = 'GenerationError';
    this.problems = problems;
  }
}
