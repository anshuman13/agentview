import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { openAgent } from '../../../sessions/agents';
import { newUntitled } from '../../../workspace/editor/tabs/tabStore';
import { isPage, pageOn, type Page } from '../../pages';
import type { Editor, View } from './workbenchLogic';

type Setter<T> = Dispatch<SetStateAction<T>>;

type Workbench = {
  openAssistant: () => void;
  openPage: (p: Page) => void;
  toggleTheme: () => void;
  setView: Setter<View>;
  setSidebar: Setter<boolean>;
  setEditor: Setter<Editor>;
  setChatOpen: Setter<boolean>;
  setTerminal: Setter<boolean>;
  setPhone: Setter<boolean>;
};

// Runs the commands the palette and shortcuts send as agentview:command events.
export function useWorkbenchCommands(w: Workbench) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the other handlers only call state setters, so only toggleTheme must be fresh
  useEffect(() => {
    const onCommand = (e: Event) => {
      const [kind, arg] = (e as CustomEvent<{ id: string }>).detail.id.split(':');
      if (kind === 'assistant' || (kind === 'view' && arg === 'assistant')) w.openAssistant();
      else if (kind === 'view') {
        w.setView(arg as View);
        w.setSidebar(true);
      } else if (kind === 'tab') showTab(w, arg);
      else if (kind === 'page' && isPage(arg) && pageOn(arg)) w.openPage(arg);
      else if (kind === 'terminal') w.setTerminal((v) => !v);
      else if (kind === 'switchEditor') w.setEditor((v) => (v === 'file' ? 'browser' : 'file'));
      else if (kind === 'phone') w.setPhone((v) => !v);
      else if (kind === 'toggleSidebar') w.setSidebar((v) => !v);
      else if (kind === 'toggleChat') w.setChatOpen((v) => !v);
      else if (kind === 'theme') w.toggleTheme();
    };
    // A chat step's output opened in a new untitled editor tab.
    const onText = (e: Event) => {
      newUntitled((e as CustomEvent<string>).detail);
      showTab(w, 'code');
    };
    window.addEventListener('agentview:command', onCommand);
    window.addEventListener('agentview:open-text', onText);
    return () => {
      window.removeEventListener('agentview:command', onCommand);
      window.removeEventListener('agentview:open-text', onText);
    };
  }, [w.toggleTheme]);
}

function showTab(w: Workbench, arg: string) {
  if (arg === 'agents') return openAgent();
  if (arg === 'chat') w.setChatOpen(true);
  else if (arg === 'term') w.setTerminal(true);
  else w.setEditor(arg === 'code' ? 'file' : (arg as 'browser'));
  if (arg === 'chat') window.dispatchEvent(new CustomEvent('agentview:focus'));
}
