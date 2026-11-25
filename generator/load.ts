import { createRequire } from 'node:module';
import path from 'node:path';
import { GenerationError } from './errors.ts';
import type { CoreJs } from './types.ts';

const require = createRequire(import.meta.url);

function isGeneratedModule(name: string): boolean {
  return name.startsWith('es.') || name.startsWith('web.');
}

/** The tables of core-js-compat describe the modules of the same release, so a mismatch makes the table wrong. */
export function checkVersions(coreJs: string, compat: string): void {
  if (coreJs !== compat) {
    throw new GenerationError([
      `core-js ${coreJs} does not match core-js-compat ${compat}: install one version of both`,
    ]);
  }
}

export function loadCoreJs(): CoreJs {
  const packageJson = require.resolve('core-js/package.json');
  const compatPackageJson = require.resolve('core-js-compat/package.json');
  const version = (require(packageJson) as { version: string }).version;
  checkVersions(version, (require(compatPackageJson) as { version: string }).version);

  const allData = require('core-js-compat/data.json') as Record<string, Record<string, string>>;
  const data: Record<string, Record<string, string>> = {};
  for (const [name, targets] of Object.entries(allData)) {
    if (isGeneratedModule(name)) {
      data[name] = targets;
    }
  }

  return {
    root: path.dirname(packageJson),
    version,
    modules: Object.keys(data),
    data,
    entries: require('core-js-compat/entries.json') as Record<string, string[]>,
  };
}
