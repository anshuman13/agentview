// Times a sandbox server (made by sandbox.sh) so before and after numbers come from the same command.
//   bun scripts/audit/measure.ts routes <server url> [runs]   median and worst ms of each read-only GET route
//   bun scripts/audit/measure.ts memory <server url> <pid> <minutes>   polls the routes the web app polls, logs RSS
// Refuses the live ports so it never reads or loads the live server.
const [mode, base, a3, a4] = process.argv.slice(2);
if (!base || /:(7777|7790)\b/.test(base)) throw new Error('usage: measure.ts routes|memory <sandbox server url> ...');

// Read-only routes that do not reach the network, spawn tools or stream.
const ROUTES = [
  '/api/sessions',
  '/api/sessions/pins',
  '/api/sessions/seen',
  '/api/sessions/bin',
  '/api/sessions/search?q=server%20queue',
  '/api/sessions/search?q=zzznomatch',
  '/api/state',
  '/api/settings',
  '/api/attention',
  '/api/findings',
  '/api/runs',
  '/api/repos',
  '/api/worktrees',
  '/api/memory',
  '/api/feature-use',
  '/api/chat/subchats',
  '/api/chat/spawned',
  '/api/files',
  '/api/search?q=index',
  '/api/dir?path=',
  '/api/mcp/config',
  '/api/usage',
  '/api/board/specs',
  '/api/sketches',
  '/api/dev-servers',
];

const time = async (path: string) => {
  const t = performance.now();
  const r = await fetch(base + path);
  const body = await r.arrayBuffer();
  return { ms: performance.now() - t, status: r.status, bytes: body.byteLength };
};
const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)] ?? 0;

if (mode === 'routes') {
  const runs = Number(a3 ?? 9);
  const rows = [];
  for (const path of ROUTES) {
    await time(path);
    const samples = [];
    for (let i = 0; i < runs; i++) samples.push(await time(path));
    const ms = samples.map((s) => s.ms);
    rows.push({
      path,
      status: samples[0]?.status,
      kb: Math.round((samples[0]?.bytes ?? 0) / 102.4) / 10,
      median: Math.round(median(ms) * 10) / 10,
      max: Math.round(Math.max(...ms) * 10) / 10,
    });
  }
  rows.sort((x, y) => y.median - x.median);
  for (const r of rows) console.log(`${r.median}\t${r.max}\t${r.status}\t${r.kb}KB\t${r.path}`);
} else if (mode === 'memory') {
  const pid = Number(a3);
  const minutes = Number(a4 ?? 60);
  const rss = () => {
    const out = Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(pid)])
      .stdout.toString()
      .trim();
    return Math.round(Number(out) / 1024);
  };
  // One tick stands for one minute of an open web app: it polls the list, state and seen, and searches once.
  console.log(`tick\trss_mb`);
  console.log(`0\t${rss()}`);
  for (let tick = 1; tick <= minutes; tick++) {
    for (let i = 0; i < 12; i++) {
      await Promise.all(['/api/sessions', '/api/state', '/api/sessions/seen', '/api/attention'].map(time));
    }
    await time(`/api/sessions/search?q=word${tick}`);
    if (tick % 10 === 0) console.log(`${tick}\t${rss()}`);
  }
  Bun.gc(true);
} else {
  throw new Error(`unknown mode ${mode}`);
}
