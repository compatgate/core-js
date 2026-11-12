/**
 * Objects that core-js builds inside `internals/` and that modules then extend. The key is the file name in
 * `internals/`. A module takes the object with `require('../internals/<name>')`, alone or with one property
 * access such as `.IteratorPrototype`. The parser cannot see what these files export, so the list names the object.
 */
export const INTERNAL_OBJECTS: Readonly<Record<string, { object: string; prototype: boolean }>> = {
  'iterators-core': { object: 'Iterator', prototype: true },
};
