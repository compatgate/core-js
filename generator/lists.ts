/**
 * Objects that core-js builds inside `internals/` and that modules then extend. The parser cannot see what these
 * files export, so the list names the object. The key `<file>` is the export of `require('../internals/<file>')`;
 * the key `<file>.<property>` is one property of it, as in `.IteratorPrototype`. One file can export several objects,
 * so a property or a bare export that the list does not name is not an object.
 */
export const INTERNAL_OBJECTS: Readonly<Record<string, { object: string; prototype: boolean }>> = {
  'iterators-core.IteratorPrototype': { object: 'Iterator', prototype: true },
};
