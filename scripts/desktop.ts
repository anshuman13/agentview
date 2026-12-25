// Drives the desktop app through its test bridge on 127.0.0.1:7778 (desktop/app/src/shell/bridge.rs).
//   bun scripts/desktop.ts state | frames
//   bun scripts/desktop.ts read                     (every text and icon that shows, with left, top, width and height, in a test copy)
//   bun scripts/desktop.ts inspect                  (text that is cut or overlaps, and what is past the window's edge, in a test copy)
//   bun scripts/desktop.ts keys "text hello" "shift+Enter" "Backspace" "hold Escape"
//   bun scripts/desktop.ts click 120 340 [right] [double]   (window points: a 2x shot's pixels halved)
//   bun scripts/desktop.ts click "Fix the login bug" [right] [double]   (text, tooltip or icon name that shows, in a test copy)
//   bun scripts/desktop.ts click back | click forward   (the mouse's side buttons; `click Back` is the label)
//   bun scripts/desktop.ts swipe back | swipe forward 700 400   (two fingers on a trackpad, in the middle without a point)
//   bun scripts/desktop.ts hover 120 340 | hover "New chat here"
//   bun scripts/desktop.ts open usage | open <chat id>
//   bun scripts/desktop.ts theme light | dark       (not saved)
//   bun scripts/desktop.ts settle                   (answers once nothing loads or moves, after 5 s at most)
//   bun scripts/desktop.ts scroll 120 340 400       (window points at x y; a negative last number scrolls up)
//   bun scripts/desktop.ts scroll 120 340 0 300     (a fourth number goes to the right)
//   bun scripts/desktop.ts drag 120 340 120 500
//   bun scripts/desktop.ts window minimise | hide | show | size 800 600
//   bun scripts/desktop.ts shot /tmp/app.png
//   bun scripts/desktop.ts clipboard text <s> | clipboard image /tmp/a.png   (a test copy's own clipboard)
//   bun scripts/desktop.ts pick /tmp/a.txt /tmp/b.txt   (answers its next file panel; without one the panel is cancelled)
// --gpui, the flag from before the GPUI app was the only one, is still accepted and ignored.
import { bodyOf, call } from './desktopBridge';

const argv = process.argv.slice(2).filter((a) => a !== '--gpui');
const [cmd, ...args] = argv;
const usage =
  'usage: desktop.ts state | read | inspect | frames | open <page or chat id> | keys <key>... | click <label or x y> [right] [double] | click back|forward | hover <label or x y> | scroll <x> <y> <dy> [dx] | swipe back|forward [x y] | drag <x1> <y1> <x2> <y2> | theme light|dark | settle | window minimise|hide|show|size <w> <h> | shot <absolute .png path> | clipboard text <s> | clipboard image <path> | pick <path>...';
try {
  if (!cmd) throw new Error(usage);
  console.log(await call(Number(process.env.AGENTVIEW_BRIDGE_PORT ?? 7778), cmd, bodyOf(cmd, args)));
} catch (e) {
  console.error((e as Error).message);
  process.exit(cmd ? 1 : 2);
}
