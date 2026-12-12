import { expect, test } from 'bun:test';
import { tsconfigSchema } from './configSchemas';
import {
  describe,
  keySuggestions,
  locate,
  parseJsonTree,
  type Schema,
  validateJson,
  valueSuggestions,
} from './jsonSchema';

const schema: Schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    vcs: { description: 'Version control.', anyOf: [{ $ref: '#/$defs/Vcs' }, { type: 'null' }] },
    tags: { type: 'array', items: { type: 'string' } },
    extra: { type: 'object', additionalProperties: { type: 'number' } },
  },
  $defs: {
    Vcs: {
      type: 'object',
      additionalProperties: false,
      properties: {
        clientKind: { description: 'The client.', oneOf: [{ $ref: '#/$defs/Kind' }] },
        enabled: { type: 'boolean' },
      },
    },
    Kind: { type: 'string', enum: ['git', 'hg'] },
  },
};

const issues = (text: string) =>
  validateJson(schema, text).map((i) => ({ text: text.slice(i.from, i.to), message: i.message }));

test('parses JSONC with comments and trailing commas, with offsets', () => {
  const tree = parseJsonTree('{ // c\n "a": [1, /* x */ "b",], }');
  expect(tree?.kind).toBe('object');
  if (tree?.kind !== 'object') return;
  expect(tree.props[0].key).toBe('a');
  expect(tree.props[0].keyFrom).toBe(8);
  expect(parseJsonTree('{ "a": ')).toBeNull();
});

test('nested objects through $ref and anyOf: unknown keys, wrong types and enums', () => {
  expect(issues('{ "vcs": { "clientKind": "git", "enabled": true } }')).toEqual([]);
  expect(issues('{ "vcs": null }')).toEqual([]);
  expect(issues('{ "vcs": { "nope": 1 } }')).toEqual([{ text: '"nope"', message: 'Property nope is not allowed.' }]);
  expect(issues('{ "vcs": { "enabled": "yes" } }')).toEqual([
    { text: '"yes"', message: 'Incorrect type. Expected boolean.' },
  ]);
  expect(issues('{ "vcs": { "clientKind": "svn" } }')).toEqual([
    { text: '"svn"', message: 'Value is not accepted. Valid values: "git", "hg".' },
  ]);
  expect(issues('{ "vcs": 3 }')).toEqual([{ text: '3', message: 'Incorrect type. Expected object | null.' }]);
  expect(issues('{ "top": 1 }')).toEqual([{ text: '"top"', message: 'Property top is not allowed.' }]);
});

test('additionalProperties schemas and array items', () => {
  expect(issues('{ "extra": { "x": 1, "y": "2" }, "tags": ["a", 2] }')).toEqual([
    { text: '"2"', message: 'Incorrect type. Expected number.' },
    { text: '2', message: 'Incorrect type. Expected string.' },
  ]);
});

test('locates keys and values in unfinished text', () => {
  const at = (text: string) => locate(text, text.indexOf('|') < 0 ? text.length : text.indexOf('|'));
  expect(at('{ "vcs": { "cl')).toEqual({ path: ['vcs'], at: 'key', keys: [] });
  expect(at('{ "vcs": { "enabled": true, "clientKind": "')).toMatchObject({ path: ['vcs', 'clientKind'], at: 'value' });
  expect(at('{ "tags": ["a", ')).toMatchObject({ path: ['tags', 1], at: 'value' });
  expect(locate('{ "vcs": {  "enabled": true } }', 11)).toEqual({ path: ['vcs'], at: 'key', keys: ['enabled'] });
});

test('key and value suggestions with descriptions', () => {
  expect(keySuggestions(schema, ['vcs'], ['enabled']).map((k) => [k.key, k.description, k.type])).toEqual([
    ['clientKind', 'The client.', 'enum'],
  ]);
  expect(valueSuggestions(schema, ['vcs', 'clientKind'])).toEqual(['git', 'hg']);
  expect(valueSuggestions(schema, ['vcs', 'enabled'])).toEqual([true, false]);
  expect(describe(schema, ['vcs'])).toBe('Version control.');
});

test('the tsconfig schema allows unnamed compiler options but no unknown top-level keys', () => {
  const text = '{ "compilerOptions": { "strict": "yes", "someNewFlag": true }, "includes": [] }';
  expect(validateJson(tsconfigSchema, text).map((i) => text.slice(i.from, i.to))).toEqual(['"yes"', '"includes"']);
});
