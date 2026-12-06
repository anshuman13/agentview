import { useSyncExternalStore } from 'react';
import { PORTFOLIO_PREF, portfolioShown } from '../../../shared/finance/world';

// The per-device hide switch for everything personal on Finance; a new browser starts hidden.
const listeners = new Set<() => void>();

export const isPortfolioShown = () => {
  try {
    return portfolioShown(localStorage.getItem(PORTFOLIO_PREF));
  } catch {
    return false;
  }
};

export function setPortfolioShown(on: boolean) {
  try {
    if (on) localStorage.setItem(PORTFOLIO_PREF, 'shown');
    else localStorage.removeItem(PORTFOLIO_PREF);
  } catch {}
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
