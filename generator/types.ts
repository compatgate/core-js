export interface CoreJs {
  /** The directory of the core-js package: it holds `modules/` and `internals/`. */
  root: string;
  version: string;
  /** Keys of `data.json`, only `es.*` and `web.*`, in the order of `data.json`. */
  modules: readonly string[];
  /** `data.json` without the `esnext.*` modules. */
  data: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** `entries.json`: the modules that each entry point pulls in. */
  entries: Readonly<Record<string, readonly string[]>>;
}

export interface Entry {
  path: string;
  modules: readonly string[];
}
