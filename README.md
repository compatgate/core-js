# @compatgate/core-js

Finds the [core-js](https://github.com/zloirock/core-js) modules that polyfill a browser feature.

You give it feature ids of [`@mdn/browser-compat-data`](https://github.com/mdn/browser-compat-data) (BCD), the
browsers you target and the version of core-js of your project. For each feature it tells you whether the targets need
a polyfill, which modules provide it, or why core-js cannot help.

The package reads a table that a generator builds from the sources of core-js and the data of BCD. A daily workflow
opens a pull request when core-js, BCD or `@compatgate/core` publish a new version.

## Install

```sh
pnpm add @compatgate/core-js
```

The package needs Node 22.12 or newer.

## Use

```ts
import { resolvePolyfills } from '@compatgate/core-js';

const result = resolvePolyfills({
  features: ['javascript.builtins.Array.toSorted', 'javascript.builtins.Nope.nope'],
  targets: ['safari 15.6', 'chrome 100'],
  coreJsVersion: '3.51.0',
});

console.log(result.get('javascript.builtins.Array.toSorted'));
// { status: 'polyfill', modules: ['es.array.to-sorted'] }
console.log(result.get('javascript.builtins.Nope.nope'));
// { status: 'none' }
```

`targets` is a browserslist query or an array of queries. It must not be empty. `coreJsVersion` is the version of
core-js that your project installs, as `3.x` or `3.x.y`.

`resolvePolyfills` returns a `Map` from each feature id to a result:

| `status`   | Meaning                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `polyfill` | A target lacks the feature. `modules` lists the core-js modules to load, in the order of core-js.                          |
| `native`   | Every target supports the feature. No module is needed.                                                                    |
| `none`     | core-js cannot polyfill the feature: the id is unknown, or `requires` names the core-js version that adds a needed module. |

For `none` with `requires`, raise the core-js version of your project to that version. The check covers the modules
that the feature depends on too, so you never load a polyfill that silently does nothing.

## Where the ids come from

A feature id is a key of BCD, such as `javascript.builtins.Array.toSorted` or `api.URL.canParse_static`.
[`@compatgate/core`](https://github.com/compatgate/compatgate) reports such an id in the `feature` of each finding
that it makes in your code. Pass those ids to `resolvePolyfills`.

`@compatgate/core` ships its own snapshot of BCD, and this package a table built from another one. An id from a finding
can be missing from the table when the snapshots differ. Then the result is `none` without `requires`: treat it as
"core-js has no module for this id", not as an error.

## One core-js version

This package pins one exact version of `core-js-compat`, and the table comes from the same version of `core-js`.
Install that version of `core-js` in your project and pass it as `coreJsVersion`. With another version, the module
names and the browser data of the table can disagree with the modules that your project has.

To read the pinned version:

```sh
node -p "require('@compatgate/core-js/package.json').dependencies['core-js-compat']"
```

## License

MIT OR Apache-2.0
