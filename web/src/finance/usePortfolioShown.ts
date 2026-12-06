import { useSyncExternalStore } from 'react';
import { PORTFOLIO_PREF, portfolioShown } from '../../../shared/finance/world';
import { readText, saveText } from '../ui/util';

// The per-device hide switch for everything personal on Finance; a new browser starts hidden.
const listeners = new Set<() => void>();

export const isPortfolioShown = () => portfolioShown(readText(PORTFOLIO_PREF));

export function setPortfolioShown(on: boolean) {
  saveText(PORTFOLIO_PREF, on ? 'shown' : null);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  addEventListener('storage', l);
  return () => {
    listeners.delete(l);
    removeEventListener('storage', l);
  };
};

export const usePortfolioShown = () => useSyncExternalStore(subscribe, isPortfolioShown);
