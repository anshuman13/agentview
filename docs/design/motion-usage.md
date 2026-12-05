# Motion

Motion is short and quiet, and it only says what changed. Values are on the Motion token page.

## Principles
- Hover and selected changes are instant (`--dur-hover`, 0ms, like Claude); small fades use `--dur-fast` or `--dur`.
- Dialogs fade in with a slight scale over `--dur-dialog`; sheets, drawers and pushed views slide over
  `--motion-duration` with `--motion-ease-in` to enter and `--motion-ease-out` to exit.
- What moves: sheets, dialogs, drawers, newly streamed text, the sketch zoom. Lists, rows and pages do not animate.
- Reduced motion turns every transition and animation off.
- Information is never carried by motion alone: status dots, skeletons and spinners keep a static colour, icon or
  adjacent text.

```do
example: spinner-with-text
```

```dont
example: spinner-alone
```

## Details

- Durations come from `--dur-fast`, `--dur` and the `--pulse*` tokens. Hover and selected changes use `--dur-hover` (0ms: Claude's hover is instant) on rows, buttons, menu items, section heads, cards and the composer border. Dialogs fade in with a 0.99 scale over `--dur-dialog` (170ms), `--motion-ease-in` to open and `--motion-ease-out` to close (web confirm dialogs since 26 Nov 2026: `--radius-sheet` 16px, no border in light, title 15px medium, buttons `--radius`); Tokens.kt has `durHover` and `durDialog`. Sheets, drawers and pushed views use `--motion-duration` (250ms) with `--motion-ease-in` (enter, cubic-bezier(0.2, 0, 0, 1)) and `--motion-ease-out` (exit, cubic-bezier(0.3, 0, 1, 1)); Tokens.kt has the same as `motionDuration`, `motionEaseIn` and `motionEaseOut`. A web `Sheet` opts in with the `ui-motion` class (the Travel sheets do): it rises and its scrim fades in with the enter pair, and drag-dismiss and close settle with the exit pair. On Android `Sheet(motion = true)` does the same for the Travel sheets through `ui/SheetMotion.kt`, which gives the sheet's slide and scrim fade `motionDuration` with `motionEaseIn` (material3 has one spec for open and close); animator scale 0 makes it instant. The phone Codex Lists drawer uses the same pair both ways: web `.as-drawer` slides in and, with a `leaving` state held in Codex, out with its scrim; Android opens with a `motionDuration` tween, and a pick, Back and a scrim tap all close through `DrawerState.close()`, which `DrawerMotion` (ui/SheetMotion.kt) sets to `motionDuration` with `motionEaseOut` (27 Nov 2026).
- Every web bottom sheet and phone-width menu sheet slides out when it closes (27 Nov 2026). On unmount `Sheet` and the phone `Menu` sheet call `leaveCopy` (ui/sheetLeave.ts), which leaves an inert, `aria-hidden` copy with its ids stripped: the sheet slides down (`as-sheet-down`) and the scrim fades over `--motion-duration` with `--motion-ease-out`, and the copy is removed on animationend (600ms fallback). The More sheet, and `.as-dialog` sheets above 900px, sink 24px and fade instead. A sheet that mounts in the same commit cancels the copy, so swaps and Back to a parent sheet stay instant; drag, scrim tap and Esc keep the sheet's own slide; reduced motion makes no copy.
- Streamed assistant text fades in as it arrives, on web and Android (27 Nov 2026). Only the text added since the last render fades, from opacity 0 over `--motion-duration` with `--motion-ease-in`; text already shown is never faded again. Text already there when a message mounts (chat opened mid-reply, switch back, reconnect replay, Android scroll back) shows at full opacity; a paragraph, list or heading block that appears after its message is on screen fades from its first chunk (web `fresh` in chat/Chat.tsx, Android `LocalFreshBlock` per block index in ui/Markdown.kt). A reply that starts streaming while its chat is showing fades from its opening words, including each text segment between tool steps: the transcript remembers the item ids it has shown since its first render with items (web `freshReplies` and `knownIds` in streamFade.ts, Android `FreshReplies` handed out once per row so scroll back does not re-fade) and passes `fresh` to `Markdown`, which counts all its blocks as new. Web wraps the new ranges in `.md-new` spans (chat/transcript/streamFade.ts, `FADE_MS` matches the token); Android tints the new range's alpha in `fadedText` (ui/StreamFade.kt). It is off under reduced motion and at animator scale 0.
- On web a Sketch card zooms into the sketch view and back out with the View Transitions API: the card and `.sk-view` share the `sk-zoom` name, and its group uses `--motion-duration` with `--motion-ease-in`. Without the API, or with reduced motion, the switch is instant.
- Every transition and animation is either inside `@media (prefers-reduced-motion: no-preference)` or covered by the global reduce override at the end of base.css, which sets `animation: none` and `transition: none` with `!important` on `*`, `*::before` and `*::after`. Do not weaken it (no `:not()` exceptions).
- `scroll-behavior: smooth` needs a `no-preference` wrapper.
- `styles/motion.test.ts` enforces the override and the smooth-scroll rule.

