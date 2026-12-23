// Reads what an agent wrote. Each problem names its place, because the message goes back to the agent.
export class Broken extends Error {}

export type Fields = Record<string, unknown>;

export const KEBAB = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ID = new RegExp(`^${KEBAB}$`);

export function fields(value: unknown, where: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Broken(`${where} is not an object`);
  return value as Fields;
}

export function items(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new Broken(`${where} is not a list`);
  return value;
}

export function words(value: unknown, where: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Broken(`${where} is missing`);
  return value.trim();
}

export function oneOf<T extends string>(value: unknown, known: readonly T[], where: string): T {
  const found = known.find((k) => k === value);
  if (!found) throw new Broken(`${where} is not one of ${known.join(', ')}`);
  return found;
}

export function kebab(value: unknown, where: string) {
  const id = words(value, where);
  if (!ID.test(id)) throw new Broken(`${where} "${id}" is not kebab-case`);
  return id;
}

// what: "screens have the id".
export function unique(values: string[], what: string) {
  const twice = values.find((v, i) => values.indexOf(v) !== i);
  if (twice !== undefined) throw new Broken(`two ${what} "${twice}"`);
}

export function read<T>(text: string, file: string, parse: (top: Fields) => T): { value: T } | { problem: string } {
  try {
    return { value: parse(fields(JSON.parse(text), 'the file')) };
  } catch (e) {
    if (e instanceof Broken) return { problem: `${file}: ${e.message}` };
    if (e instanceof SyntaxError) return { problem: `${file} is not valid JSON` };
    throw e;
  }
}
