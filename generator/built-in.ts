/**
 * What one call in a core-js module defines, in the terms of the BCD id search:
 * a global name (`Iterator`), a static member (`Promise.try`) or a prototype member (`Set.prototype.union`).
 * The name is the core-js term: its helpers `getBuiltIn` and `defineBuiltIn` cover web globals such as `URL` too.
 * The parser of `modules/` and the author comments both give built-ins, and each built-in is looked up in BCD.
 */
export type BuiltIn =
  | { kind: 'global'; name: string }
  | { kind: 'static'; object: string; member: string }
  | { kind: 'proto'; object: string; member: string };

export function formatBuiltIn(builtIn: BuiltIn): string {
  switch (builtIn.kind) {
    case 'global':
      return builtIn.name;
    case 'static':
      return `${builtIn.object}.${builtIn.member}`;
    case 'proto':
      return `${builtIn.object}.prototype.${builtIn.member}`;
  }
}

/** A key for sets and maps: built-ins with equal fields give equal keys. */
export function builtInKey(builtIn: BuiltIn): string {
  return `${builtIn.kind} ${formatBuiltIn(builtIn)}`;
}
