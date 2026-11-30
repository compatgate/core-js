import { readFileSync } from 'node:fs';

const REGISTRY = 'https://registry.npmjs.org';

/**
 * Asks the registry whether `name@version` exists. Only 200 and 404 answer the question: any other status throws, so
 * that an outage of the registry never reads as "not published" and starts a second publish.
 */
export async function isPublished(name: string, version: string): Promise<boolean> {
  // The registry wants the slash of a scoped name encoded.
  const response = await fetch(`${REGISTRY}/${name.replaceAll('/', '%2F')}/${version}`);
  if (response.status === 200) {
    return true;
  }
  if (response.status === 404) {
    return false;
  }
  throw new Error(`The registry answered ${response.status} for ${name}@${version}`);
}

/** Prints `version=` and `publish=` for `$GITHUB_OUTPUT`. */
export async function main(): Promise<void> {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    name: string;
    version: string;
  };
  const published = await isPublished(manifest.name, manifest.version);
  console.log(`version=${manifest.version}`);
  console.log(`publish=${!published}`);
}

if (import.meta.main) {
  await main();
}
