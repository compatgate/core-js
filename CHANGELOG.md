# @compatgate/core-js

## 0.1.2

### Patch Changes

- Updates @mdn/browser-compat-data 8.1.8 -> 8.1.12 and @compatgate/core 0.2.0 -> 0.3.1. The table: 0 ids added, 0 removed, 0 changed.

## 0.1.1

### Patch Changes

- A read of a global by its bare name counts as a dependency. `api.URLSearchParams.delete.value_parameter` and `api.URLSearchParams.has.value_parameter` now depend on `web.url-search-params`, `api.structuredClone` on `es.map`: on targets without native `URLSearchParams` or `Map` the answer loads them. Other targets get the same answer.

## 0.1.0

### Minor Changes

- The first release: the core-js modules that polyfill a BCD feature id for browserslist targets, from a table generated from the core-js sources.
