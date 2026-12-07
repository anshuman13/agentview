import { createStore } from '../../ui/hooks/createStore';

const opened = createStore<string[]>([]);
let openedChat = '';
export const getOpened = opened.get;
export const getOpenedChat = () => openedChat;
export function setOpenedChat(chat: string) {
  openedChat = chat;
}
export const setOpened = opened.set;
export const useOpened = () => opened.use();
