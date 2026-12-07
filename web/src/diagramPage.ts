import { renderDiagram } from './chat/transcript/diagram/renderDiagram';
import './styles/tokens.css';
import './styles/features/diagramPage.css';

// The phone's diagram viewer loads this page in a WebView and calls window.render(src, dark).
declare global {
  interface Window {
    render: (src: string, dark: boolean) => Promise<void>;
  }
}

// biome-ignore lint/style/noNonNullAssertion: diagram.html has the diagram element
const box = document.getElementById('diagram')!;
let seq = 0;

window.render = async (src, dark) => {
  const mine = ++seq;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const r = await renderDiagram(src, dark ? 'dark' : 'light');
  if (mine !== seq) return;
  if ('svg' in r) {
    box.innerHTML = r.svg;
    const svg = box.querySelector('svg');
    svg?.style.removeProperty('max-width');
    svg?.setAttribute('width', '100%');
  } else {
    box.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'dia-page-err', textContent: r.error }),
    );
  }
};
