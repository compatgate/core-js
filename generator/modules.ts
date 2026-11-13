import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { findDefinitions } from './definitions.ts';
import { MANUAL_PAIRS, NOT_FEATURES } from './lists.ts';
import { formatTriple, GenerationError, type CoreJs, type Triple } from './types.ts';

export interface ModuleInfo {
  triples: Triple[];
  /** Absolute paths: the module, its submodules and every internals file they require, for steps 2 and 4. */
  files: string[];
}

/**
 * Reads each module of `data.json` with the submodules it requires. A submodule is a file in `modules/` that is not
 * a `data.json` module: core-js splits one feature across such files, so their triples belong to the owner.
 */
export function collectModules(
  coreJs: CoreJs,
  manual: typeof MANUAL_PAIRS = MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES = NOT_FEATURES,
): Map<string, ModuleInfo> {
  const { modules, problems } = readModules(coreJs, manual, notFeatures);
  if (problems.length > 0) {
    throw new GenerationError(problems);
  }
  return modules;
}

/** `collectModules` without the throw: the table build adds the problems of the later steps to these. */
export function readModules(
  coreJs: CoreJs,
  manual: typeof MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES,
): { modules: Map<string, ModuleInfo>; problems: string[] } {
  const known = new Set(coreJs.modules);
  const problems: string[] = [];
  const reached = new Set<string>();
  const result = new Map<string, ModuleInfo>();

  for (const name of Object.keys(manual)) {
    if (!known.has(name)) {
      problems.push(`manual pair for ${name}, which is not a module of data.json: remove it from MANUAL_PAIRS`);
    }
  }

  for (const name of coreJs.modules) {
    const triples = new Map<string, Triple>();
    const unresolved: string[] = [];
    const files: string[] = [];
    const seen = new Set<string>();
    const stack = [path.join(coreJs.root, 'modules', `${name}.js`)];

    for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      let source: string;
      try {
        source = readFileSync(file, 'utf8');
      } catch (error) {
        problems.push(`cannot read ${path.relative(coreJs.root, file)} for ${name}: ${(error as Error).message}`);
        continue;
      }
      files.push(file);

      const definitions = findDefinitions(source);
      const isInternal = path.basename(path.dirname(file)) === 'internals';
      if (!isInternal) {
        for (const triple of definitions.triples) {
          triples.set(`${triple.kind} ${formatTriple(triple)}`, triple);
        }
        // The line number alone does not say which file of the module it belongs to.
        const relative = path.relative(coreJs.root, file).split(path.sep).join('/');
        unresolved.push(...definitions.unresolved.map(detail => `${relative} ${detail}`));
      }

      // Reversed, so that the stack visits the requires in the order of the file.
      const next: string[] = [];
      for (const internal of definitions.requires.internals) {
        next.push(path.join(coreJs.root, 'internals', `${internal}.js`));
      }
      for (const required of definitions.requires.modules) {
        if (!known.has(required)) {
          reached.add(required);
          next.push(path.join(coreJs.root, 'modules', `${required}.js`));
        }
      }
      stack.push(...next.reverse());
    }

    if (Object.hasOwn(manual, name)) {
      const pair = manual[name]!;
      result.set(name, { triples: 'triples' in pair ? [...pair.triples] : [...triples.values()], files });
      continue;
    }
    // A module without a feature gets no row, so its unresolved definitions cannot hide a feature.
    if (Object.hasOwn(notFeatures, name)) {
      result.set(name, { triples: [...triples.values()], files });
      continue;
    }
    for (const detail of unresolved) {
      problems.push(`unresolved definition in ${name}: ${detail}`);
    }
    result.set(name, { triples: [...triples.values()], files });
  }

  for (const file of readdirSync(path.join(coreJs.root, 'modules')).sort()) {
    const name = path.basename(file, '.js');
    if (file.endsWith('.js') && /^(es|web)\./.test(name) && !known.has(name) && !reached.has(name)) {
      problems.push(`subsystem module ${name} without owner: no module of data.json requires it`);
    }
  }

  return { modules: result, problems };
}
