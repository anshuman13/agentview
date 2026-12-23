# Motion

Motion is short and quiet, and it only says what changed.

## Principles
- Hover and selection are instant. Lists, rows, folds and pages do not animate.
- Nothing repeats: no pulsing dot, shimmer or blinking on the desktop, so an idle window draws no frames.
- Information is never carried by motion alone: a running state has a static icon or a word beside it.

```do
A static icon with "Running" beside it
```

```dont
A spinning icon with no word beside it
```

## Phone
- Sheets, the Lists drawer, page slides and the sketch zoom use the motion tokens in `Tokens.kt` (`durHover`,
  `durDialog`, `motionDuration`, `motionEaseIn`, `motionEaseOut`) through `ui/SheetMotion.kt`.
- Streamed text fades in as it arrives: only the text added since the last draw, never text already shown
  (`ui/StreamFade.kt`).
- `WorkArc` turns smoothly, one turn in 1.2 seconds. Only its own layer is drawn again, at 30 frames a second where the screen can.
- `WorkDots`, `StatusDot` and running times change once a second, all in the same frame
  (`rememberBeat` and `rememberNow` in `ui/Collect.kt`). Besides `WorkArc` only voice and the `Spinner` of a short load draw every frame;
  `UiRulesTest` fails on any other endless animation.
- Timers and polls use `WhileStarted`, so nothing runs while the app is out of sight.
- Every move is instant at animator scale 0.
