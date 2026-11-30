import { isRecord } from './guards.ts';
import type { BuiltIn } from './built-in.ts';

function candidates(builtIn: BuiltIn): string[] {
  switch (builtIn.kind) {
    case 'global':
      return [`javascript.builtins.${builtIn.name}`, `api.${builtIn.name}`];
    case 'static':
      return [
        `javascript.builtins.${builtIn.object}.${builtIn.member}`,
        `api.${builtIn.object}.${builtIn.member}_static`,
        `api.${builtIn.object}.${builtIn.member}`,
      ];
    case 'proto':
      return [`javascript.builtins.${builtIn.object}.${builtIn.member}`, `api.${builtIn.object}.${builtIn.member}`];
  }
}

/** The first candidate that BCD has. A built-in without an id is not an error: BCD does not describe every property. */
export function findId(builtIn: BuiltIn, ids: ReadonlySet<string>): string | undefined {
  return candidates(builtIn).find(id => ids.has(id));
}

/**
 * The ids of a built-in. A global has a second one: compatgate names `new X()` by the constructor entry `api.X.X` when
 * BCD has it, and `X()` by the first candidate. A consumer gets either id from a finding, so each needs a row.
 */
export function findIds(builtIn: BuiltIn, ids: ReadonlySet<string>): string[] {
  const result: string[] = [];
  const first = findId(builtIn, ids);
  if (first !== undefined) {
    result.push(first);
  }
  if (builtIn.kind === 'global') {
    const constructed = `api.${builtIn.name}.${builtIn.name}`;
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
