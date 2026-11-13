import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'acorn';
import { COMMENT_EXCEPTIONS } from './lists.ts';
import type { ModuleInfo } from './modules.ts';
import { formatTriple, type CoreJs, type Triple } from './types.ts';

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
const GLOBAL = new RegExp(`^(${IDENTIFIER})$`);

function parsePath(text: string): Triple | undefined {
  const proto = PROTO_BRACKET.exec(text) ?? PROTO_DOT.exec(text);
  if (proto) {
    return { kind: 'proto', object: proto[1] === '%TypedArray%' ? 'TypedArray' : proto[1]!, member: proto[2]! };
  }
  const staticMember = STATIC.exec(text);
  if (staticMember) {
    return { kind: 'static', object: staticMember[1]!, member: staticMember[2]! };
  }
  const global = GLOBAL.exec(text);
  if (global) {
    return { kind: 'global', name: global[1]! };
  }
  return undefined;
}

interface CommentPath {
  /** The path as the author wrote it, for messages and for the exception list. */
  path: string;
  triple: Triple;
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
      const triple = parsePath(match[1]!);
      if (triple) {
        found.push({ path: match[1]!, triple });
      }
    },
  });
  return found;
}

/** The paths to public properties that the comments of one file name, as triples. */
export function commentPaths(source: string): Triple[] {
  return commentEntries(source).map(entry => entry.triple);
}

/**
 * Every comment path of a module and its submodules needs a triple of the module: otherwise the parser missed
 * a definition. Files of `internals/` are skipped, because their comments describe helpers, not the module.
 * Returns the problems.
 */
export function checkComments(
  coreJs: CoreJs,
  modules: ReadonlyMap<string, ModuleInfo>,
  exceptions: typeof COMMENT_EXCEPTIONS = COMMENT_EXCEPTIONS,
): string[] {
  const problems: string[] = [];
  const modulesDir = path.join(coreJs.root, 'modules') + path.sep;

  for (const name of Object.keys(exceptions)) {
    if (!modules.has(name)) {
      problems.push(`stale comment exception for ${name}: the module is not a module of data.json`);
    }
  }

  for (const [name, info] of modules) {
    const known = new Set([...info.triples, ...info.excluded].map(triple => `${triple.kind} ${formatTriple(triple)}`));
    const skipped = new Set((Object.hasOwn(exceptions, name) ? exceptions[name]! : []).map(entry => entry.path));
    const seen = new Set<string>();
    const reported = new Set<string>();

    for (const file of info.files) {
      if (!file.startsWith(modulesDir)) {
        continue;
      }
      for (const entry of commentEntries(readFileSync(file, 'utf8'))) {
        seen.add(entry.path);
        if (skipped.has(entry.path) || reported.has(entry.path)) {
          continue;
        }
        if (!known.has(`${entry.triple.kind} ${formatTriple(entry.triple)}`)) {
          reported.add(entry.path);
          problems.push(`comment without definition in ${name}: ${entry.path}`);
        }
      }
    }

    for (const skippedPath of skipped) {
      if (!seen.has(skippedPath)) {
        problems.push(`stale comment exception for ${name}: ${skippedPath} is not in a comment of the module`);
      }
    }
  }
  return problems;
}
