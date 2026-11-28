import { Button } from '../ui/Button';
import { EmptyState } from '../ui/Panel';
import { Skeleton } from '../ui/Skeleton';
import { useFinance } from './useFinance';

export function Finance({ shown }: { shown: boolean }) {
  const { data, error, reload } = useFinance(shown);
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load finance" hint={error} action={<Button size="sm" onClick={() => void reload()}>Retry</Button>} />;
  if (!data) return <Skeleton />;
  if (!data.accounts.length) return <EmptyState icon="graph-line" title="No finance data yet" />;
  return <div className="wk"><div className="wk-scroll"><div className="mt-page fn-page" /></div></div>;
}
