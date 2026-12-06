import { PORTFOLIO_PREF, portfolioShown } from '../../../shared/finance/world';
import { readText, saveText } from '../ui/util';
import { createStore } from '../ui/hooks/createStore';

// The per-device hide switch for everything personal on Finance; a new browser starts hidden.
const shown = createStore(portfolioShown(readText(PORTFOLIO_PREF)));
globalThis.addEventListener?.('storage', () => shown.set(portfolioShown(readText(PORTFOLIO_PREF))));

export const isPortfolioShown = shown.get;

export function setPortfolioShown(on: boolean) {
  saveText(PORTFOLIO_PREF, on ? 'shown' : null);
  shown.set(on);
}

export const usePortfolioShown = () => shown.use();
