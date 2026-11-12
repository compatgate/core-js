import type { Triple } from './types.ts';

/**
 * Objects that core-js builds inside `internals/` and that modules then extend. The parser cannot see what these
 * files export, so the list names the object. The key `<file>` is the export of `require('../internals/<file>')`;
 * the key `<file>.<property>` is one property of it, as in `.IteratorPrototype`. One file can export several objects,
 * so a property or a bare export that the list does not name is not an object.
 */
export const INTERNAL_OBJECTS: Readonly<Record<string, { object: string; prototype: boolean }>> = {
  'iterators-core.IteratorPrototype': { object: 'Iterator', prototype: true },
};

/**
 * Comment paths that a module names without a definition the parser can see. The key is the module, `path` is the path
 * as the comment writes it. An entry that names an unknown module or a path that no comment of the module has fails
 * the generation: the entry is stale.
 */
export const COMMENT_EXCEPTIONS: Readonly<Record<string, { path: string; reason: string }[]>> = {};

/**
 * Modules whose definitions the parser cannot read. The triples replace the parsed ones, and the unresolved
 * definitions of the module stop counting. A module that leaves `data.json` fails the generation: the entry is stale.
 */
export const MANUAL_PAIRS: Readonly<Record<string, { triples: Triple[]; reason: string }>> = {
  'es.error.cause': {
    triples: [
      { kind: 'global', name: 'Error' },
      { kind: 'global', name: 'EvalError' },
      { kind: 'global', name: 'RangeError' },
      { kind: 'global', name: 'ReferenceError' },
      { kind: 'global', name: 'SyntaxError' },
      { kind: 'global', name: 'TypeError' },
      { kind: 'global', name: 'URIError' },
      { kind: 'static', object: 'WebAssembly', member: 'CompileError' },
      { kind: 'static', object: 'WebAssembly', member: 'LinkError' },
      { kind: 'static', object: 'WebAssembly', member: 'RuntimeError' },
    ],
    reason:
      'The module fills the exported object by a computed key inside helper functions, so the parser sees no keys.',
  },
};
