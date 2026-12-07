import { useEffect } from 'react';
import { embedded, getState, subscribe } from '../store';
import { showChat } from '../../sessions/openChat';
import { tauriInvoke } from './tauri';

// Shows a chat once the live list has it: on a cold start the list arrives after the page asks.
function showWhenListed(id: string) {
  const listed = () => getState().live.some((c) => c.id === id);
  if (listed()) return showChat({ chatId: id });
  const stop = subscribe(() => {
    if (!listed()) return;
    stop();
    clearTimeout(timer);
    showChat({ chatId: id });
  });
  const timer = setTimeout(stop, 15_000);
}

// The desktop app opens the chat a menu bar notification links to (`opened_chat` in app/src-tauri/src/lib.rs).
export function useOpenedChat() {
  useEffect(() => {
    const invoke = tauriInvoke();
    if (!invoke || embedded) return;
    const take = () =>
      void invoke<string | null>('opened_chat')
        .then((id) => id && showWhenListed(id))
        .catch(() => undefined);
    take();
    window.addEventListener('agentview:opened', take);
    return () => window.removeEventListener('agentview:opened', take);
  }, []);
}
