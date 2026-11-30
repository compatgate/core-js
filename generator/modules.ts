import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { findDefinitions, type Definitions } from './definitions.ts';
import { own } from './guards.ts';
import { MANUAL_PAIRS, NOT_FEATURES, SHARED_SUBMODULES, type ManualPair } from './lists.ts';
import { GenerationError } from './errors.ts';
import { formatBuiltIn, builtInKey, type BuiltIn } from './built-in.ts';
import type { CoreJs } from './types.ts';

export interface ModuleInfo {
  builtIns: BuiltIn[];
  /**
   * Parsed built-ins that a manual pair excludes. They are not features of the module, but the parser saw them, so a
   * comment that names one is not a missed definition.
   */
  excluded: BuiltIn[];
  /** Absolute paths: the module, its submodules and every internals file they require, for steps 2 and 4. */
  files: string[];
}

/**
 * Reads each module of `data.json` with the submodules it requires. A submodule is a file in `modules/` that is not
 * a `data.json` module: core-js splits one feature across such files, so their built-ins belong to the owner.
 */
export function collectModules(
  coreJs: CoreJs,
  manual: typeof MANUAL_PAIRS = MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES = NOT_FEATURES,
  shared: typeof SHARED_SUBMODULES = SHARED_SUBMODULES,
): Map<string, ModuleInfo> {
  const { modules, problems } = readModules(coreJs, manual, notFeatures, shared);
  if (problems.length > 0) {
    throw new GenerationError(problems);
  }
  return modules;
}

export interface ReadModules {
  modules: Map<string, ModuleInfo>;
  problems: string[];
  /** Keys of `INTERNAL_OBJECTS` that some file used. */
  internalObjects: Set<string>;
  /** Each submodule and the `data.json` modules that reach it, in the order of `data.json`. */
  reachedBy: Map<string, string[]>;
}

interface Site {
  file: string;
  text: string;
  message: string;
}

/** `collectModules` without the throw: the table build adds the problems of the later steps to these. */
export function readModules(
  coreJs: CoreJs,
  manual: typeof MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES,
  shared: typeof SHARED_SUBMODULES,
): ReadModules {
  const known = new Set(coreJs.modules);
  const problems = Object.keys(manual)
    .filter(name => !known.has(name))
    .map(name => `manual pair for ${name}, which is not a module of data.json: remove it from MANUAL_PAIRS`);
  const reachedBy = new Map<string, string[]>();
  const result = new Map<string, ModuleInfo>();
  const internalObjects = new Set<string>();

  for (const name of coreJs.modules) {
    const walk = walkModule(coreJs, known, name);
    problems.push(...walk.problems);
    for (const key of walk.internalObjects) {
      internalObjects.add(key);
    }
    for (const submodule of walk.submodules) {
      const owners = reachedBy.get(submodule);
      if (owners === undefined) {
        reachedBy.set(submodule, [name]);
      } else {
        owners.push(name);
      }
    }
    const excluded = excludeShared(name, walk, shared);
    const pair = own(manual, name);
    const left =
      pair === undefined ? walk.unresolved : applyPair(name, pair, walk.builtIns, excluded, walk.unresolved, problems);
    // A module without a feature gets no row, so its unresolved definitions cannot hide a feature.
    if (!Object.hasOwn(notFeatures, name)) {
      problems.push(
        ...left.map(site => `unresolved definition in ${name}: ${site.file} ${site.message}: \`${site.text}\``),
      );
    }
    result.set(name, { builtIns: [...walk.builtIns.values()], excluded, files: walk.files });
  }

  problems.push(...ownerlessSubmodules(coreJs, known, reachedBy));
  return { modules: result, problems, internalObjects, reachedBy };
}

/** What the walk from one `data.json` module through its requires finds. */
interface ModuleWalk {
  /** The built-ins of the module and its submodules, by `builtInKey`. */
  builtIns: Map<string, BuiltIn>;
  unresolved: Site[];
  files: string[];
  internalObjects: Set<string>;
  /** Required modules outside `data.json`, in the order the walk meets them. */
  submodules: Set<string>;
  /** The built-ins that the file of each submodule defines. */
  submoduleBuiltIns: Map<string, BuiltIn[]>;
  problems: string[];
}

function walkModule(coreJs: CoreJs, known: ReadonlySet<string>, name: string): ModuleWalk {
  const walk: ModuleWalk = {
    builtIns: new Map(),
    unresolved: [],
    files: [],
    internalObjects: new Set(),
    submodules: new Set(),
    submoduleBuiltIns: new Map(),
    problems: [],
  };
  const seen = new Set<string>();
  const stack = [path.join(coreJs.root, 'modules', `${name}.js`)];
  for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const definitions = visitFile(coreJs, name, file, walk);
    if (definitions !== undefined) {
      // Reversed, so that the stack visits the requires in the order of the file.
      stack.push(...requiredFiles(coreJs, known, definitions, walk.submodules).reverse());
    }
  }
  return walk;
}

/** Adds what one file defines to the walk; `undefined` when the file cannot be read. */
function visitFile(coreJs: CoreJs, name: string, file: string, walk: ModuleWalk): Definitions | undefined {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    walk.problems.push(`cannot read ${path.relative(coreJs.root, file)} for ${name}: ${(error as Error).message}`);
    return undefined;
  }
  walk.files.push(file);
  const definitions = findDefinitions(source);
  for (const key of definitions.internalObjects) {
    walk.internalObjects.add(key);
  }
  if (path.basename(path.dirname(file)) !== 'internals') {
    const module = path.basename(file, '.js');
    if (module !== name) {
      walk.submoduleBuiltIns.set(module, definitions.builtIns);
    }
    for (const builtIn of definitions.builtIns) {
      walk.builtIns.set(builtInKey(builtIn), builtIn);
    }
    // The line number alone does not say which file of the module it belongs to.
    const relative = path.relative(coreJs.root, file).split(path.sep).join('/');
    walk.unresolved.push(...definitions.unresolved.map(site => ({ file: relative, ...site })));
  }
  return definitions;
}

/** The files that a file requires: every internals file, and the modules outside `data.json`, which it records. */
function requiredFiles(
  coreJs: CoreJs,
  known: ReadonlySet<string>,
  definitions: Definitions,
  submodules: Set<string>,
): string[] {
  const internals = definitions.requires.internals.map(internal =>
    path.join(coreJs.root, 'internals', `${internal}.js`),
  );
  const required = definitions.requires.modules.filter(module => !known.has(module));
  for (const module of required) {
    submodules.add(module);
  }
  return [...internals, ...required.map(module => path.join(coreJs.root, 'modules', `${module}.js`))];
}

/**
 * Moves the built-ins of every shared submodule that another module owns out of the walk, and returns them as the
 * excluded built-ins of the module.
 */
function excludeShared(name: string, walk: ModuleWalk, shared: typeof SHARED_SUBMODULES): BuiltIn[] {
  const excluded: BuiltIn[] = [];
  for (const [submodule, builtIns] of walk.submoduleBuiltIns) {
    const owner = own(shared, submodule)?.owner;
    if (owner === undefined || owner === name) {
      continue;
    }
    for (const builtIn of builtIns) {
      if (walk.builtIns.delete(builtInKey(builtIn))) {
        excluded.push(builtIn);
      }
    }
  }
  return excluded;
}

function ownerlessSubmodules(
  coreJs: CoreJs,
  known: ReadonlySet<string>,
  reachedBy: ReadonlyMap<string, readonly string[]>,
): string[] {
  return readdirSync(path.join(coreJs.root, 'modules'))
    .sort()
    .filter(file => file.endsWith('.js'))
    .map(file => path.basename(file, '.js'))
    .filter(name => /^(es|web)\./.test(name) && !known.has(name) && !reachedBy.has(name))
    .map(name => `submodule ${name} without owner: no module of data.json requires it`);
}

/**
 * Applies the exclusions and the extra built-ins of a manual pair to `builtIns` in place, moves the excluded built-ins to
 * `excluded`, and returns the unresolved sites that the pair does not accept. Every part of the pair that no longer
 * matches the parse is a stale-entry problem.
 */
function applyPair(
  name: string,
  pair: ManualPair,
  builtIns: Map<string, BuiltIn>,
  excluded: BuiltIn[],
  unresolved: readonly Site[],
  problems: string[],
): Site[] {
  const { exclude = [], builtIns: extra = [], accept = [] } = pair;
  const stale = (what: string): void => {
    problems.push(`stale manual pair for ${name}: ${what}`);
  };
  for (const builtIn of exclude) {
    if (builtIns.delete(builtInKey(builtIn))) {
      excluded.push(builtIn);
    } else {
      stale(`the excluded ${formatBuiltIn(builtIn)} is no longer parsed`);
    }
  }
  for (const builtIn of extra) {
    if (builtIns.has(builtInKey(builtIn))) {
      stale(`the parse already gives ${formatBuiltIn(builtIn)}`);
    } else {
      builtIns.set(builtInKey(builtIn), builtIn);
    }
  }
  const matches = unresolved.map(site =>
    accept.findIndex(entry => entry.file === site.file && entry.text === site.text),
  );
  accept.forEach((entry, index) => {
    if (!matches.includes(index)) {
      stale(`no unresolved definition at ${entry.file}: \`${entry.text}\``);
    }
  });
  return unresolved.filter((_site, index) => matches[index] === -1);
}
