import { isPage, type Page } from '../../pages';

export type View = 'assistant' | 'explorer' | 'changes' | 'github' | 'chats' | 'sessions';
export type Editor = 'file' | 'browser' | 'agents' | 'work' | 'assistant' | Page;

// The one editor pane that is shown: the offline notice replaces everything but Codex.
export const activeOf = (
  showing: Editor,
  unreachable: boolean,
  openFile: string | null,
): Editor | 'offline' | 'empty' =>
  showing === 'assistant'
    ? 'assistant'
    : unreachable
      ? 'offline'
      : showing === 'browser' || showing === 'agents' || showing === 'work' || isPage(showing)
        ? showing
        : openFile
          ? 'file'
          : 'empty';
