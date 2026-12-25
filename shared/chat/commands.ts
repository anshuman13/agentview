import type { BackgroundShell } from '../protocol';

// A command that runs until it is stopped: a dev server, a watcher or a log that is followed.
const STAYS = [
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|watch|preview)\b/,
  /\b(?:next|nuxt|astro|wrangler|vercel|netlify)\s+dev\b/,
  /(?:^|[;&|]\s*|\b(?:npx|bunx)\s+)vite\b(?!\s+(?:build|optimize)\b)/,
  /\b(?:rails|hugo|php\s+artisan|jekyll)\s+(?:s|server|serve)\b/,
  /\bflask\s+run\b|\bmanage\.py\s+runserver\b|\buvicorn\b|\bhttp\.server\b/,
  /\bcargo\s+watch\b|(?:^|\s)--(?:watch|hot)\b(?!=false)/,
  /\btail\b[^;&|]*\s(?:-\w*[fF]\b|--follow\b)/,
];

export const stays = (command: string) => STAYS.some((r) => r.test(command));

// The commands that still run and that the chat waits for, since the agent goes on when one ends.
export const waitedFor = (shells: BackgroundShell[] = []) => shells.filter((s) => !s.endedAt && !s.stays);
