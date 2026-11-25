/**
 * What one call in a core-js module defines, in the terms of the BCD id search:
 * a global name (`Iterator`), a static member (`Promise.try`) or a prototype member (`Set.prototype.union`).
 * The parser of `modules/` and the author comments both give triples, and each triple is looked up in BCD.
 */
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

/** A key for sets and maps: triples with equal fields give equal keys. */
export function tripleKey(triple: Triple): string {
  return `${triple.kind} ${formatTriple(triple)}`;
}
