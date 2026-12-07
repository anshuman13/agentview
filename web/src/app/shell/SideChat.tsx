import { useEffect } from 'react';
import { embedded, send, setUi, useStore } from '../store';
import { IconButton, Tooltip } from '../../ui';
import { Icon } from '../../ui/Icon';
import { saveText } from '../../ui/util';
import { chatPlace, useWorkspace } from '../../sessions/pickers/folders';

export function useSideChat() {
  const chatId = useStore((s) => s.session.id);
  const beside = useStore((s) => (s.ui.beside && s.ui.beside !== s.session.id ? s.ui.beside : null));
  const besideGone = useStore(
    (s) => Boolean(s.ui.beside) && s.live.length > 0 && !s.live.some((c) => c.id === s.ui.beside),
  );

  useEffect(() => {
    if (besideGone) setUi({ beside: null });
    else saveText('agentview.beside', beside ?? '');
  }, [beside, besideGone]);

  // The side column tells the page which chat it shows; the page keeps the title and the stored id in step.
  useEffect(() => {
    if (embedded) {
      if (chatId) window.parent.postMessage({ type: 'agentview:chat', id: chatId }, location.origin);
      return;
    }
    const on = (e: MessageEvent) => {
      if (e.origin === location.origin && e.data?.type === 'agentview:chat' && typeof e.data.id === 'string')
        setUi({ beside: e.data.id });
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [chatId]);

  return beside;
}

export function SideChat({ beside }: { beside: string }) {
  const chat = useStore((s) => s.live.find((c) => c.id === s.ui.beside));
  const { folders } = useWorkspace(beside);
  return (
    <section className="main pane center beside">
      <div className="beside-head">
        <Icon name="comment-discussion" small />
        {chat ? (
          <Tooltip text={`${chat.title}\n${chat.cwd}`} describe={false}>
            <span className="name">{`${chatPlace(folders, chat.cwd)} · ${chat.title}`}</span>
          </Tooltip>
        ) : (
          <span className="name">Chat</span>
        )}
        <span className="spacer" />
        <IconButton
          icon="arrow-left"
          label="Show this chat in the main column"
          onClick={() => send({ type: 'view', id: beside })}
        />
        <IconButton icon="close" label="Close the side chat" onClick={() => setUi({ beside: null })} />
      </div>
      {/* biome-ignore lint/a11y/useIframeTitle: aria-label names the frame; title attributes are banned by the ui rules (enforce.test.ts) */}
      <iframe
        key={beside}
        className="beside-frame"
        aria-label="Side chat"
        src={`/?chat=${encodeURIComponent(beside)}`}
      />
    </section>
  );
}
