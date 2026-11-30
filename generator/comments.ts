import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'acorn';
import { own } from './guards.ts';
import { COMMENT_EXCEPTIONS } from './lists.ts';
import type { ModuleInfo } from './modules.ts';
import { builtInKey, type BuiltIn } from './built-in.ts';
import type { CoreJs } from './types.ts';

const IDENTIFIER = '[A-Za-z_$][\\w$]*';
const MEMBER = `(?:${IDENTIFIER}|@@${IDENTIFIER})`;

// The words that core-js authors put after a path. Other words (`internal`, `case`, `dev`) mark prose
// that only starts with a quoted name, so those comments are not paths.
const KINDS = new Set([
  'method',
  'getter',
  'setter',
  'constructor',
  'property',
  'accessor',
  'accessors',
  'constant',
  'constants',
  'well-known',
  'object',
]);

const COMMENT = /^\s*`([^`]+)`\s+([A-Za-z-]+)/;
const PROTO_BRACKET = new RegExp(`^(%TypedArray%|${IDENTIFIER})\\.prototype\\[(@@${IDENTIFIER})\\]$`);
const PROTO_DOT = new RegExp(`^(%TypedArray%|${IDENTIFIER})\\.prototype\\.(${MEMBER})$`);
const STATIC = new RegExp(`^(${IDENTIFIER})\\.(${MEMBER})$`);
const GLOBAL = new RegExp(`^${IDENTIFIER}$`);

function parsePath(text: string): BuiltIn | undefined {
  const proto = PROTO_BRACKET.exec(text) ?? PROTO_DOT.exec(text);
  if (proto) {
    return { kind: 'proto', object: proto[1] === '%TypedArray%' ? 'TypedArray' : proto[1]!, member: proto[2]! };
  }
  const staticMember = STATIC.exec(text);
  if (staticMember) {
    return { kind: 'static', object: staticMember[1]!, member: staticMember[2]! };
  }
  return GLOBAL.test(text) ? { kind: 'global', name: text } : undefined;
}

interface CommentPath {
  /** The path as the author wrote it, for messages and for the exception list. */
  path: string;
  builtIn: BuiltIn;
}

function commentEntries(source: string): CommentPath[] {
  const found: CommentPath[] = [];
  parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'script',
    onComment: (_block, text) => {
      const match = COMMENT.exec(text);
      if (!match || !KINDS.has(match[2]!)) {
        return;
      }
      const builtIn = parsePath(match[1]!);
      if (builtIn) {
        found.push({ path: match[1]!, builtIn });
      }
    },
  });
  return found;
}

/** The paths to public properties that the comments of one file name, as built-ins. */
export function commentPaths(source: string): BuiltIn[] {
  return commentEntries(source).map(entry => entry.builtIn);
}

/**
 * Every comment path of a module and its submodules needs a built-in of the module: otherwise the parser missed
 * a definition. Files of `internals/` are skipped, because their comments describe helpers, not the module.
 * Returns the problems.
 */
export function checkComments(
  coreJs: CoreJs,
  modules: ReadonlyMap<string, ModuleInfo>,
  exceptions: typeof COMMENT_EXCEPTIONS = COMMENT_EXCEPTIONS,
): string[] {
  const problems = Object.keys(exceptions)
    .filter(name => !modules.has(name))
    .map(name => `stale comment exception for ${name}: the module is not a module of data.json`);
  const modulesDir = path.join(coreJs.root, 'modules') + path.sep;
  for (const [name, info] of modules) {
    const skipped = new Set((own(exceptions, name) ?? []).map(entry => entry.path));
    problems.push(...moduleProblems(name, info, modulesDir, skipped));
  }
  return problems;
}

function moduleProblems(name: string, info: ModuleInfo, modulesDir: string, skipped: ReadonlySet<string>): string[] {
  const known = new Set([...info.builtIns, ...info.excluded].map(builtInKey));
  const entries = info.files
    .filter(file => file.startsWith(modulesDir))
    .flatMap(file => commentEntries(readFileSync(file, 'utf8')));
  const seen = new Set(entries.map(entry => entry.path));
  const missing = new Set(
    entries.filter(entry => !skipped.has(entry.path) && !known.has(builtInKey(entry.builtIn))).map(entry => entry.path),
  );
  return [
    ...[...missing].map(missingPath => `comment without definition in ${name}: ${missingPath}`),
    ...[...skipped]
      .filter(skippedPath => !seen.has(skippedPath))
      .map(skippedPath => `stale comment exception for ${name}: ${skippedPath} is not in a comment of the module`),
  ];
}
