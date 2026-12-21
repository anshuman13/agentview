// Drives the desktop app through its test bridge: the Tauri app on 127.0.0.1:7778 (app/src-tauri/src/bridge.rs),
// or with --gpui the GPUI app on 127.0.0.1:7779 (desktop/app/src/shell/bridge.rs).
//   bun scripts/desktop.ts eval "return document.title"
//   bun scripts/desktop.ts keys "text hello" "shift+Enter" "Backspace"
//   bun scripts/desktop.ts shot /tmp/app.png
//   bun scripts/desktop.ts --gpui state | frames | keys <key>... | shot <path>
const argv = process.argv.slice(2);
const gpui = argv[0] === '--gpui';
const [cmd, ...args] = gpui ? argv.slice(1) : argv;
const port = gpui ? 7779 : 7778;
const routes: Record<string, () => string> = gpui
  ? { state: () => '', frames: () => '', keys: () => args.join('\n'), shot: () => args[0] ?? '' }
  : { eval: () => args.join(' '), keys: () => args.join('\n'), shot: () => args[0] ?? '' };
if (!cmd || !routes[cmd]) {
  console.error(
    gpui
      ? 'usage: desktop.ts --gpui state | frames | keys <key>... | shot <absolute .png path>'
      : 'usage: desktop.ts eval <js> | keys <key>... | shot <absolute .png path>',
  );
  process.exit(2);
}
const res = await fetch(`http://127.0.0.1:${port}/${cmd}`, {
  method: 'POST',
  body: routes[cmd](),
  signal: AbortSignal.timeout(30_000),
}).catch((e) => {
  console.error(`desktop app not reachable on 127.0.0.1:${port} (${e.message})`);
  process.exit(1);
});
console.log(await res.text());
if (!res.ok) process.exit(1);
