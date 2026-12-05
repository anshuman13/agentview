# Motion

Motion is short and quiet, and it only says what changed. Values are on the Motion token page.

## Principles
- One curve, `--curve` (`cubic-bezier(0.2, 0, 0, 1)`), and two durations: `--t-quick` 100ms and `--t-open` 150ms.
- Row hover and selection are instant. Button and IconButton hover backgrounds fade in over `--t-quick`.
- Menus and popovers fade and move 4px from their anchor over `--t-open` (menus scale from 0.97 at the trigger corner
  and do not animate when opened by keyboard); dialogs fade and scale from 0.98 over `--t-open`; toasts rise over
  `--t-open`. Closing an overlay fades over `--t-quick`.
- What moves: overlays, newly streamed text, the sketch zoom. Lists, rows, folds and pages do not animate.
- Reduced motion sets both durations to 0ms and turns every transition and animation off.
- Information is never carried by motion alone: status dots, the loading bar and spinners keep a static colour, icon
  or adjacent text.

```do
example: spinner-with-text
```

```dont
example: spinner-alone
```

## Details

- `--t-hover-delay` (300ms) delays the sash highlight so a pointer crossing the sash does not flash it.
- `--motion-duration` (250ms) times the longer moves: the streamed-text fade, the check pop on a task, the Codex Lists
  drawer, the MCP detail and the sketch zoom; `--motion-ease-out` closes the drawer. `--pulse-fast`, `--pulse` and
  `--pulse-slow` time the status dots, skeleton shimmer and indeterminate Progress.
- Streamed assistant text fades in as it arrives, on web and Android. Only the text added since the last render fades,
  from opacity 0 over `--motion-duration`; text already shown is never faded again. Text already there when a message
  mounts (chat opened mid-reply, switch back, reconnect replay, Android scroll back) shows at full opacity. A reply that
  starts streaming while its chat is showing fades from its opening words, including each text segment between tool
  steps (web `freshReplies` and `knownIds` in `chat/transcript/streamFade.ts`, `FADE_MS` matches the token; Android
  `FreshReplies` and `fadedText` in `ui/StreamFade.kt`). It is off under reduced motion and at animator scale 0.
- A Sketch card zooms into the sketch view and back out with the View Transitions API (`sk-zoom`). Without the API, or
  with reduced motion, the switch is instant.
- Every transition and animation is either inside `@media (prefers-reduced-motion: no-preference)` or covered by the
  global reduce override at the end of base.css, which sets `animation: none` and `transition: none` with
  `!important` on `*`, `*::before` and `*::after`. Do not weaken it (no `:not()` exceptions).
- `scroll-behavior: smooth` needs a `no-preference` wrapper. `styles/motion.test.ts` enforces both rules.
- Android keeps its own motion tokens in `Tokens.kt` (`durHover`, `durDialog`, `motionDuration`, `motionEaseIn`,
  `motionEaseOut`) from the frozen `android/tokens.css`; its sheets and drawer use them through `ui/SheetMotion.kt`.
