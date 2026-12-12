// The project the stub's real tsserver answers about (cookie av-ts=1); the test serves the same text as /api/file.
export const TS_PROJECT: Record<string, string> = {
  'tsconfig.json': '{"compilerOptions":{"strict":true,"noEmit":true}}',
  'server/src/session/compaction.ts':
    '/** How many turns a chat keeps. */\nexport const limit = 10;\n\nfunction double(n: number) {\n  return n * 2;\n}\n\nexport const twice = double(limit);\nexport const turns = [limit, twice];\n',
  'server/src/session/chatMentions.ts': 'export const mentions: number[] = [];\n',
  'server/src/session/shapes.ts':
    'export interface Shape {\n  area(): number;\n}\n\nexport class Square implements Shape {\n  area() {\n    return 4;\n  }\n}\n\nexport class Circle implements Shape {\n  area() {\n    return 3;\n  }\n}\n\nexport abstract class Store {\n  abstract load(): string;\n}\n\nexport class FileStore extends Store {\n  load() {\n    return "";\n  }\n}\n',
};
