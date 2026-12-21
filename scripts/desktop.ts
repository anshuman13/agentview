// Drives the desktop app through its test bridge on 127.0.0.1:7778 (app/src-tauri/src/bridge.rs).
//   bun scripts/desktop.ts eval "return document.title"
//   bun scripts/desktop.ts keys "text hello" "shift+Enter" "Backspace"
//   bun scripts/desktop.ts shot /tmp/app.png
const [cmd, ...args] = process.argv.slice(2);
const routes: Record<string, () => string> = {
  eval: () => args.join(' '),
  keys: () => args.join('\n'),
  shot: () => args[0] ?? '',
};
if (!cmd || !routes[cmd]) {
  console.error('usage: desktop.ts eval <js> | keys <key>... | shot <absolute .png path>');
  process.exit(2);
}
const res = await fetch(`http://127.0.0.1:7778/${cmd}`, {
  method: 'POST',
  body: routes[cmd](),
  signal: AbortSignal.timeout(30_000),
}).catch((e) => {
  console.error(`desktop app not reachable on 127.0.0.1:7778 (${e.message})`);
  process.exit(1);
});
console.log(await res.text());
if (!res.ok) process.exit(1);
