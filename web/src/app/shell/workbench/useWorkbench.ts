import { useEffect, useState } from 'react';
import { getState, useStore } from '../../store';
import { view as storeView } from '../../store/view';
import { loadAppSettings } from '../../appSettings';
import { useApiBase } from '../../api';
import { track } from '../../featureUse';
import { isPage, type Page } from '../../pages';
import { useTheme } from '../../theme';
import { useUnreachable } from '../Unreachable';
import { useDeepLink } from './useDeepLink';
import { useWorkbenchKeys } from './useWorkbenchKeys';
import { useWorkbenchCommands } from './useWorkbenchCommands';
import { activeOf, type Editor, type View } from './workbenchLogic';
import { setShownWork } from '../../../chat/chatActions';

// Below 700px the sidebar starts folded away; useResize folds it whenever the page beside it gets too narrow.
const NARROW = '(max-width: 699px)';

// The workbench's navigation: the editor, the sidebar view and the panes that open and close.
export function useWorkbench() {
  const openFile = useStore((s) => s.ui.openFile);
  const chatId = useStore((s) => s.session.id);
  const [editor, setEditor] = useState<Editor>('file');
  const [seenAssistant, setSeenAssistant] = useState(false);
  const [agentSel, setAgentSel] = useState<string | null>(null);
  const [workTurn, setWorkTurn] = useState<string | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const openPage = (p: Page) => {
    track(`page:${p}`);
    setPage(p);
    setEditor(p);
  };
  const closePage = () => {
    setPage(null);
    setEditor((e) => (isPage(e) ? 'file' : e));
  };
  const [sidebar, setSidebar] = useState(() => !matchMedia(NARROW).matches);
  const [chatOpen, setChatOpen] = useState(true);
  const [view, setView] = useState<View>('chats');
  const [phone, setPhone] = useState(false);
  const [macs, setMacs] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const [theme, toggleTheme] = useTheme();

  const showView = (v: View) => {
    if (v === 'assistant') return openAssistant(view === 'assistant' && editor === 'assistant' && sidebar);
    if (editor === 'assistant') {
      setEditor('file');
      setView(v);
      setSidebar(true);
      return;
    }
    if (v === view) setSidebar((s) => !s);
    else {
      setView(v);
      setSidebar(true);
    }
  };
  // The lists go in the sidebar and the feed in the editor area.
  const openAssistant = (toggleSidebar = false) => {
    setEditor('assistant');
    if (toggleSidebar) setSidebar(false);
    else {
      setView('assistant');
      setSidebar(true);
    }
    window.dispatchEvent(new Event('assistant:shown'));
  };

  const shownPage = page && editor === page ? page : '';
  useEffect(() => {
    storeView.page = shownPage;
  }, [shownPage]);

  useEffect(() => {
    const show = () => setTerminal(true);
    window.addEventListener('agentview:terminal', show);
    return () => window.removeEventListener('agentview:terminal', show);
  }, []);

  const base = useApiBase();
  // biome-ignore lint/correctness/useExhaustiveDependencies: base is the trigger: a new API base reloads the settings
  useEffect(() => void loadAppSettings(), [base]);
  useWorkbenchKeys({
    toggleChat: () => setChatOpen((v) => !v),
    toggleSidebar: () => setSidebar((v) => !v),
    toggleTerminal: () => setTerminal((v) => !v),
    switchEditor: () => setEditor((v) => (v === 'file' ? 'browser' : 'file')),
  });

  // A file Claude edits while a page or the browser is shown goes to Open Editors without taking the editor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when Claude opens a file; editor is read from that render
  useEffect(() => {
    if (!openFile) return;
    if (getState().ui.follow && editor !== 'file') return;
    setEditor('file');
  }, [openFile]);

  useEffect(() => {
    const open = () => setChatOpen(true);
    window.addEventListener('open-agent', open);
    return () => window.removeEventListener('open-agent', open);
  }, []);

  useEffect(() => {
    // A turn's tool calls open as a tab in the editor area, the widest pane, so the chat keeps its width.
    const open = (e: Event) => {
      setWorkTurn(String((e as CustomEvent<unknown>).detail));
      setEditor('work');
    };
    window.addEventListener('open-work', open);
    return () => window.removeEventListener('open-work', open);
  }, []);
  const closeWork = () => {
    setWorkTurn(null);
    setEditor((e) => (e === 'work' ? 'file' : e));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens once per mount; closeWork only calls setters
  useEffect(() => {
    const close = () => closeWork();
    window.addEventListener('close-work', close);
    return () => window.removeEventListener('close-work', close);
  }, []);

  useWorkbenchCommands({
    openAssistant,
    openPage,
    toggleTheme,
    setView,
    setSidebar,
    setEditor,
    setChatOpen,
    setTerminal,
    setPhone,
  });

  useDeepLink(chatId);

  const unreachable = useUnreachable();
  const active = activeOf(editor, unreachable, openFile);
  const shownTurn = active === 'work' ? workTurn : null;
  useEffect(() => setShownWork('workbench', shownTurn), [shownTurn]);
  useEffect(() => {
    if (editor === 'assistant') setSeenAssistant(true);
  }, [editor]);

  return {
    openFile,
    chatId,
    editor,
    setEditor,
    seenAssistant,
    agentSel,
    setAgentSel,
    workTurn,
    closeWork,
    page,
    sidebar,
    setSidebar,
    chatOpen,
    setChatOpen,
    view,
    setView,
    phone,
    setPhone,
    macs,
    setMacs,
    terminal,
    setTerminal,
    theme,
    toggleTheme,
    showView,
    openPage,
    closePage,
    active,
    unreachable,
  };
}
