// A small JSON Schema walker for config files: key and value completions, hover text and validation.

export type Schema = {
  $ref?: string;
  type?: string | string[];
  description?: string;
  markdownDescription?: string;
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  items?: Schema | Schema[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  $defs?: Record<string, Schema>;
  definitions?: Record<string, Schema>;
};

export type JsonNode =
  | { kind: 'object'; from: number; to: number; props: JsonProp[] }
  | { kind: 'array'; from: number; to: number; items: JsonNode[] }
  | { kind: 'string' | 'number' | 'boolean' | 'null'; from: number; to: number; value: unknown };
export type JsonProp = { key: string; keyFrom: number; keyTo: number; value: JsonNode };
export type SchemaIssue = { from: number; to: number; message: string };
export type JsonPath = (string | number)[];

type Token = { s: string; from: number; to: number };

const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|[{}[\]:,]|[\w.+-]+|./gy;
const isClosedString = (s: string) => /^"(?:\\.|[^"\\\n])*"$/.test(s);

// The tokens of JSON or JSONC, without whitespace and comments.
function tokens(text: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text))
    if (!/^(?:\s|\/\/|\/\*)/.test(m[0])) out.push({ s: m[0], from: m.index, to: m.index + m[0].length });
  return out;
}

const fail = (): never => {
  throw new Error('parse');
};

function literal(t: Token): JsonNode {
  const v: unknown = JSON.parse(t.s);
  if (v !== null && typeof v === 'object') fail();
  const kind = v === null ? 'null' : typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : 'string';
  return { kind, from: t.from, to: t.to, value: v };
}

// Parses JSON or JSONC (comments, trailing commas) into nodes with offsets; null when the text does not parse.
export function parseJsonTree(text: string): JsonNode | null {
  const toks = tokens(text);
  let k = 0;
  const next = () => toks[k++] ?? fail();
  const list = <T>(close: string, item: () => T): T[] => {
    const out: T[] = [];
    while (toks[k]?.s !== close) {
      out.push(item());
      if (toks[k]?.s === ',') k++;
      else if (toks[k]?.s !== close) fail();
    }
    k++;
    return out;
  };
  const prop = (): JsonProp => {
    const t = next();
    if (!isClosedString(t.s) || next().s !== ':') fail();
    return { key: JSON.parse(t.s), keyFrom: t.from, keyTo: t.to, value: value() };
  };
  const value = (): JsonNode => {
    const t = next();
    if (t.s === '{') {
      const props = list('}', prop);
      return { kind: 'object', from: t.from, to: toks[k - 1].to, props };
    }
    if (t.s === '[') {
      const items = list(']', value);
      return { kind: 'array', from: t.from, to: toks[k - 1].to, items };
    }
    return literal(t);
  };
  try {
    const node = value();
    return k === toks.length ? node : null;
  } catch {
    return null;
  }
}

type Frame = { kind: string; key: string | number; index: number; expectKey: boolean; keys: string[] };

function step(stack: Frame[], t: Token, last: { key: string }) {
  const top = stack[stack.length - 1];
  if (t.s === '{' || t.s === '[') {
    const key = top?.kind === '{' ? last.key : (top?.index ?? '');
    stack.push({ kind: t.s, key, index: 0, expectKey: t.s === '{', keys: [] });
  } else if (t.s === '}' || t.s === ']') stack.pop();
  else if (!top) return;
  else if (t.s === ':') top.expectKey = false;
  else if (t.s === ',') {
    top.expectKey = top.kind === '{';
    top.index++;
  } else if (t.s.startsWith('"') && top.kind === '{' && top.expectKey) {
    last.key = JSON.parse(t.s);
    top.keys.push(last.key);
  }
}

// Where an offset sits in possibly unfinished JSON: the path of the container, and whether a key or a value goes there.
export function locate(text: string, offset: number): { path: JsonPath; at: 'key' | 'value'; keys: string[] } {
  const stack: Frame[] = [];
  const last = { key: '' };
  for (const t of tokens(text)) {
    if (t.to > offset || (t.s.startsWith('"') && !isClosedString(t.s))) break;
    step(stack, t, last);
  }
  const top = stack[stack.length - 1];
  const path = stack.slice(1).map((f) => f.key);
  if (!top) return { path, at: 'value', keys: [] };
  if (top.kind === '[') return { path: [...path, top.index], at: 'value', keys: [] };
  if (!top.expectKey) return { path: [...path, last.key], at: 'value', keys: [] };
  // The keys of the whole object, including those after the offset, when the text parses.
  return { path, at: 'key', keys: keysOf(parseJsonTree(text), path) ?? top.keys };
}

function keysOf(tree: JsonNode | null, path: JsonPath): string[] | null {
  let node = tree;
  for (const p of path) {
    if (node?.kind === 'object') node = node.props.find((x) => x.key === p)?.value ?? null;
    else node = node?.kind === 'array' && typeof p === 'number' ? (node.items[p] ?? null) : null;
  }
  return node?.kind === 'object' ? node.props.map((p) => p.key) : null;
}

export function deref(root: Schema, s: Schema, depth = 0): Schema {
  if (!s.$ref || depth > 20) return s;
  const parts = s.$ref.replace(/^#\/?/, '').split('/').filter(Boolean);
  let at: unknown = root;
  for (const p of parts) at = (at as Record<string, unknown> | undefined)?.[p.replace(/~1/g, '/').replace(/~0/g, '~')];
  const { $ref: _, ...rest } = s;
  return at ? { ...deref(root, at as Schema, depth + 1), ...rest } : rest;
}

// The plain alternatives a schema stands for: $ref followed, anyOf and oneOf spread, allOf merged.
export function alternatives(root: Schema, s: Schema, depth = 0): Schema[] {
  const d = deref(root, s);
  if (depth > 20) return [d];
  const { anyOf, oneOf, allOf, ...base } = d;
  let out: Schema[] = [base];
  if (allOf) {
    for (const part of allOf.flatMap((p) => alternatives(root, p, depth + 1)))
      out = out.map((o) => ({
        ...part,
        ...o,
        properties: { ...part.properties, ...o.properties },
        description: o.description ?? part.description,
      }));
  }
  const choices = [...(anyOf ?? []), ...(oneOf ?? [])];
  if (!choices.length) return out;
  return choices
    .flatMap((c) => alternatives(root, c, depth + 1))
    .flatMap((c) =>
      out.map((o) => ({
        ...o,
        ...c,
        properties: { ...o.properties, ...c.properties },
        description: c.description ?? o.description,
      })),
    );
}

const patternFor = (s: Schema, key: string) =>
  Object.entries(s.patternProperties ?? {}).find(([re]) => new RegExp(re, 'u').test(key))?.[1];

// The schema of one key of a plain (already expanded) object schema.
const propSchema = (s: Schema, key: string) =>
  s.properties?.[key] ??
  patternFor(s, key) ??
  (typeof s.additionalProperties === 'object' ? s.additionalProperties : undefined);

const itemSchema = (s: Schema, i: number) => (Array.isArray(s.items) ? s.items[i] : s.items);

function childSchemas(root: Schema, s: Schema, key: string | number): Schema[] {
  return alternatives(root, s)
    .map((a) => (typeof key === 'number' ? itemSchema(a, key) : propSchema(a, key)))
    .filter((c): c is Schema => !!c);
}

// The schemas that apply at a path, each with its description.
export function schemasAt(root: Schema, path: JsonPath): Schema[] {
  let at: Schema[] = [root];
  for (const key of path) at = at.flatMap((s) => childSchemas(root, s, key));
  return at;
}

export const describe = (root: Schema, path: JsonPath) => {
  for (const s of schemasAt(root, path)) {
    const d = deref(root, s);
    const text =
      d.markdownDescription ??
      d.description ??
      alternatives(root, d).find((a) => a.markdownDescription ?? a.description)?.description;
    if (text) return text;
  }
  return '';
};

export type KeySuggestion = { key: string; description: string; type: string };

export function keySuggestions(root: Schema, path: JsonPath, used: string[]): KeySuggestion[] {
  const seen = new Map<string, KeySuggestion>();
  for (const s of schemasAt(root, path))
    for (const a of alternatives(root, s))
      for (const [key, prop] of Object.entries(a.properties ?? {}))
        if (!seen.has(key) && !used.includes(key))
          seen.set(key, { key, description: describe(root, [...path, key]), type: typeName(root, prop) });
  return [...seen.values()];
}

// The enum and const values (and true/false for booleans) allowed at a path.
export function valueSuggestions(root: Schema, path: JsonPath): unknown[] {
  const out: unknown[] = [];
  for (const s of schemasAt(root, path))
    for (const a of alternatives(root, s)) {
      if (a.enum) out.push(...a.enum);
      if ('const' in a) out.push(a.const);
      if (types(a).includes('boolean')) out.push(true, false);
    }
  return [...new Set(out)].filter((v) => v !== null || out.length === 1);
}

const types = (s: Schema) => (s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type]);

function typeName(root: Schema, s: Schema) {
  const names = alternatives(root, s).flatMap((a) =>
    a.enum || 'const' in a ? ['enum'] : types(a).filter((t) => t !== 'null'),
  );
  return [...new Set(names)].join(' | ');
}

const nodeType = (n: JsonNode) => (n.kind === 'number' && Number.isInteger(n.value) ? ['number', 'integer'] : [n.kind]);

const show = (v: unknown) => JSON.stringify(v);

function check(root: Schema, s: Schema, node: JsonNode): SchemaIssue[] {
  const alts = alternatives(root, s);
  let first: SchemaIssue[] | null = null;
  for (const a of alts) {
    if (types(a).length && !types(a).some((t) => nodeType(node).includes(t))) continue;
    const issues = checkOne(root, a, node);
    if (!issues.length) return [];
    first ??= issues;
  }
  if (first) return first;
  const all = [...new Set(alts.flatMap(types))];
  return [{ from: node.from, to: node.to, message: `Incorrect type. Expected ${all.join(' | ')}.` }];
}

function checkScalar(s: Schema, node: JsonNode & { value: unknown }): SchemaIssue[] {
  const at = { from: node.from, to: node.to };
  if ('const' in s && s.const !== node.value) return [{ ...at, message: `Value must be ${show(s.const)}.` }];
  if (s.enum && !s.enum.includes(node.value))
    return [{ ...at, message: `Value is not accepted. Valid values: ${s.enum.map(show).join(', ')}.` }];
  return [];
}

function checkOne(root: Schema, s: Schema, node: JsonNode): SchemaIssue[] {
  if (node.kind === 'array')
    return node.items.flatMap((item, i) => {
      const c = itemSchema(s, i);
      return c ? check(root, c, item) : [];
    });
  if (node.kind !== 'object') return checkScalar(s, node);
  return node.props.flatMap((p) => {
    const child = propSchema(s, p.key);
    if (child) return check(root, child, p.value);
    return s.additionalProperties === false
      ? [{ from: p.keyFrom, to: p.keyTo, message: `Property ${p.key} is not allowed.` }]
      : [];
  });
}

// Unknown keys, wrong types and values outside an enum; empty when the text does not parse.
export function validateJson(root: Schema, text: string): SchemaIssue[] {
  const node = parseJsonTree(text);
  return node ? check(root, root, node) : [];
}
