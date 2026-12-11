import { createStore } from '../../ui/hooks/createStore';
import { save, stored } from '../../ui/util';

const FORMAT_ON_SAVE = 'agentview.formatOnSave';

// Editor settings, kept per browser.
export const formatOnSave = createStore<boolean>(stored<boolean>(FORMAT_ON_SAVE, false));

export function setFormatOnSave(on: boolean) {
  save(FORMAT_ON_SAVE, on);
  formatOnSave.set(on);
}
