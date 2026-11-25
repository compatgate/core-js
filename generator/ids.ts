import { isRecord } from './guards.ts';
import type { Triple } from './triple.ts';

function candidates(triple: Triple): string[] {
  switch (triple.kind) {
    case 'global':
      return [`javascript.builtins.${triple.name}`, `api.${triple.name}`];
    case 'static':
      return [
        `javascript.builtins.${triple.object}.${triple.member}`,
        `api.${triple.object}.${triple.member}_static`,
        `api.${triple.object}.${triple.member}`,
      ];
    case 'proto':
      return [`javascript.builtins.${triple.object}.${triple.member}`, `api.${triple.object}.${triple.member}`];
  }
}

/** The first candidate that BCD has. A triple without an id is not an error: BCD does not describe every property. */
export function findId(triple: Triple, ids: ReadonlySet<string>): string | undefined {
  return candidates(triple).find(id => ids.has(id));
}

/**
 * The ids of a triple. A global has a second one: compatgate names `new X()` by the constructor entry `api.X.X` when
 * BCD has it, and `X()` by the first candidate. A consumer gets either id from a finding, so each needs a row.
 */
export function findIds(triple: Triple, ids: ReadonlySet<string>): string[] {
  const result: string[] = [];
  const first = findId(triple, ids);
  if (first !== undefined) {
    result.push(first);
  }
  if (triple.kind === 'global') {
    const constructed = `api.${triple.name}.${triple.name}`;
    if (ids.has(constructed)) {
      result.push(constructed);
    }
  }
  return result;
}

function collect(node: object, id: string, ids: Set<string>): void {
  for (const [key, value] of Object.entries(node)) {
    if (key === '__compat') {
      ids.add(id);
    } else if (isRecord(value)) {
      collect(value, `${id}.${key}`, ids);
    }
  }
}

/** Every dot-joined path to an object with `__compat`. The top-level `__meta` and `browsers` are not features. */
export function bcdIds(bcd: object): Set<string> {
  const ids = new Set<string>();
  for (const [key, value] of Object.entries(bcd)) {
    if (key !== '__meta' && key !== 'browsers' && isRecord(value)) {
      collect(value, key, ids);
    }
  }
  return ids;
}
