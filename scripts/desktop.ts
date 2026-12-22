// Drives the desktop app through its test bridge on 127.0.0.1:7778 (desktop/app/src/shell/bridge.rs).
//   bun scripts/desktop.ts state | frames
//   bun scripts/desktop.ts keys "text hello" "shift+Enter" "Backspace"
//   bun scripts/desktop.ts click 120 340 [right] [double]   (window points: a 2x shot's pixels halved)
//   bun scripts/desktop.ts hover 120 340
//   bun scripts/desktop.ts scroll 120 340 400       (window points at x y; a negative last number scrolls up)
//   bun scripts/desktop.ts drag 120 340 120 500
//   bun scripts/desktop.ts window minimise | hide | show | size 800 600
//   bun scripts/desktop.ts shot /tmp/app.png
//   bun scripts/desktop.ts clipboard text <s> | clipboard image /tmp/a.png   (a test copy's own clipboard)
//   bun scripts/desktop.ts pick /tmp/a.txt /tmp/b.txt   (answers its next file panel; without one the panel is cancelled)
// --gpui, the flag from before the GPUI app was the only one, is still accepted and ignored.
const argv = process.argv.slice(2).filter((a) => a !== '--gpui');
const [cmd, ...args] = argv;
const port = Number(process.env.AGENTVIEW_BRIDGE_PORT ?? 7778);
const routes: Record<string, () => string> = {
  state: () => '',
  frames: () => '',
  keys: () => args.join('\n'),
  click: () => args.join(' '),
  hover: () => args.join(' '),
  scroll: () => args.join(' '),
  drag: () => args.join(' '),
  window: () => args.join(' '),
  shot: () => args[0] ?? '',
  clipboard: () => args.join(' '),
  pick: () => args.join('\n'),
};
if (!cmd || !routes[cmd]) {
  console.error(
    'usage: desktop.ts state | frames | keys <key>... | click <x> <y> [right] [double] | hover <x> <y> | scroll <x> <y> <dy> | drag <x1> <y1> <x2> <y2> | window minimise|hide|show|size <w> <h> | shot <absolute .png path> | clipboard text <s> | clipboard image <path> | pick <path>...',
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
