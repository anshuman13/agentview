import { expect, it } from 'bun:test';
import { stays } from './commands';

it('knows a command that runs until it is stopped', () => {
  const on = [
    'bun run dev',
    'cd app && npm start',
    'npx vite --port 3',
    'tail -n 5 -f a.log',
    'jest --watch',
    'python3 -m http.server 8000',
  ];
  const ends = [
    'bun test',
    'npx vite build',
    'bun run build',
    'gh run watch 12',
    'tail -n 50 a.log',
    'sleep 600',
    'git commit -m "npm test"',
  ];
  expect(on.filter((c) => !stays(c))).toEqual([]);
  expect(ends.filter(stays)).toEqual([]);
});
