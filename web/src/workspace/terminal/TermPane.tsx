import { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { wsUrl } from '../../app/api';
import { backoff, closeKind } from './termReconnect';
import { onTermSettings, termSettings } from './termSettings';

// ANSI colours come from the theme tokens, so the terminal matches the app.
function termTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(`--${name}`).trim();
  const [red, green, yellow, blue, magenta, cyan] = [
    'hue-red',
    'hue-green',
    'hue-amber',
    'hue-blue',
    'hue-magenta',
    'hue-sky',
  ].map(v);
  return {
    background: v('surf-panel'),
    foreground: v('fg'),
    cursor: v('fg'),
    selectionBackground: v('selection'),
    selectionInactiveBackground: v('selection-inactive'),
    black: v('sunken'),
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white: v('fg'),
    brightBlack: v('fg-faint'),
    brightRed: red,
    brightGreen: green,
    brightYellow: yellow,
    brightBlue: blue,
    brightMagenta: magenta,
    brightCyan: cyan,
    brightWhite: v('fg-strong'),
  };
}

// Option+Left/Right jumps a word, as xterm 5 did before 6 dropped the mapping: Esc b and Esc f on a Mac, which zsh
// and bash bind by default, Ctrl+arrow elsewhere.
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
function wordJump(e: KeyboardEvent) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key === 'ArrowLeft') return mac ? '\x1bb' : '\x1b[1;5D';
  if (e.key === 'ArrowRight') return mac ? '\x1bf' : '\x1b[1;5C';
}

export function Pane({
  id,
  on,
  focus,
  clears,
  inputs,
  onGone,
}: {
  id: string;
  on: boolean;
  focus: number;
  clears: Map<string, () => void>;
  inputs: Map<string, (d: string) => void>;
  onGone: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const want = useRef(false);
  const gone = useRef(onGone);
  gone.current = onGone;

  // biome-ignore lint/correctness/useExhaustiveDependencies: creates the terminal once per pane; the maps are refs owned by the parent
  useEffect(() => {
    // biome-ignore lint/style/noNonNullAssertion: the effect runs after the ref's element mounts
    const el = host.current!;
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--font-code').trim();
    const xt = new XTerm({
      fontFamily: mono || "'SF Mono', Menlo, Monaco, monospace",
      fontSize: 13,
      scrollback: termSettings().scrollback,
      cursorBlink: true,
      theme: termTheme(),
    });
    const retheme = () => (xt.options.theme = termTheme());
    window.addEventListener('agentview:theme', retheme);
    const offSettings = onTermSettings(() => (xt.options.scrollback = termSettings().scrollback));
    const copySelection = () => {
      if (termSettings().copyOnSelect && xt.hasSelection())
        navigator.clipboard?.writeText(xt.getSelection()).catch(() => {
          // Copy on select is a convenience; the selection is still there for Cmd+C.
        });
    };
    el.addEventListener('mouseup', copySelection);
    const fit = new FitAddon();
    xt.loadAddon(fit);
    term.current = xt;
    let ws: WebSocket;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delay = backoff();
    const send = (m: object) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
    const clear = () => {
      xt.clear();
      send({ t: 'c' });
    };
    clears.set(id, clear);
    inputs.set(id, (d) => send({ t: 'i', d }));
    const resize = () => {
      if (!el.offsetHeight || !el.offsetWidth) return;
      if (!xt.element) xt.open(el);
      fit.fit();
      send({ t: 'r', c: xt.cols, r: xt.rows });
      if (want.current) {
        want.current = false;
        xt.focus();
      }
    };
    xt.attachCustomKeyEventHandler((e) => {
      const word = wordJump(e);
      if (word) {
        if (e.type === 'keydown') send({ t: 'i', d: word });
        e.preventDefault();
        return false;
      }
      if (!e.metaKey || e.type !== 'keydown') return true;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        clear();
      }
      return k !== 'k' && k !== 'j';
    });
    const connect = (retry: boolean) => {
      const sock = new WebSocket(wsUrl(`term=${encodeURIComponent(id)}`));
      ws = sock;
      sock.onopen = () => {
        delay.reset();
        if (retry) xt.reset();
        resize();
      };
      sock.onmessage = (e) => xt.write(e.data);
      sock.onclose = (e) => {
        if (closeKind(e.code) === 'gone') gone.current();
        else timer = setTimeout(() => connect(true), delay.next());
      };
    };
    connect(false);
    xt.onData((d) => send({ t: 'i', d }));
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(timer);
      ws.onclose = null;
      ws.close();
      window.removeEventListener('agentview:theme', retheme);
      offSettings();
      el.removeEventListener('mouseup', copySelection);
      clears.delete(id);
      inputs.delete(id);
      xt.dispose();
    };
  }, [id]);

  useEffect(() => {
    if (!focus) return;
    const xt = term.current;
    if (xt?.element && host.current?.offsetHeight) xt.focus();
    else want.current = true;
  }, [focus]);

  return <div className={`term-host term-pane${on ? ' on' : ''}`} ref={host} />;
}
