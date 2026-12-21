import mermaid from 'mermaid';
import { errText } from '../../../../shared/util.js';

// The script of /diagram.html. The phone's diagram viewer loads that page in a WebView and calls
// window.render(src, dark); installed phone apps depend on both.
declare global {
  interface Window {
    render: (src: string, dark: boolean) => Promise<void>;
  }
}

const box = document.getElementById('diagram') as HTMLElement;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

async function draw(id: string, src: string, dark: boolean): Promise<{ svg: string } | { error: string }> {
  try {
    // Strict is the only guard on diagram text that comes from a chat.
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: dark ? 'dark' : 'default',
    });
    return { svg: (await mermaid.render(id, src)).svg };
  } catch (e) {
    document.getElementById(`d${id}`)?.remove();
    return { error: errText(e).trim().split('\n')[0] };
  }
}

window.render = async (src, dark) => {
  const mine = ++seq;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  // One at a time: the theme set by initialize is global.
  const run = queue.then(() => draw(`mmd-${mine}`, src, dark));
  queue = run;
  const r = await run;
  if (mine !== seq) return;
  if ('svg' in r) {
    box.innerHTML = r.svg;
    const svg = box.querySelector('svg');
    svg?.style.removeProperty('max-width');
    svg?.setAttribute('width', '100%');
  } else {
    box.replaceChildren(Object.assign(document.createElement('div'), { className: 'error', textContent: r.error }));
  }
};
