import { useSyncStatus } from '../data';
import { clock } from '../tasks/week/time';
import { scanText } from '../nav';
import { Banner, Button } from '../../ui';
import { openConnectors } from '../../ops/mcpActions';

const ACCOUNT_OF: Record<string, string> = { 'calendar:work': 'alt', 'calendar:personal': 'main' };

// One banner on Today per calendar import that fails or stalls, so stale meetings are not trusted.
export function CalendarSyncNotice() {
  const { scans } = useSyncStatus();
  const bad = scans.filter((h) => h.scan.startsWith('calendar:') && scanText(h).bad);
  return bad.map((h) => (
    <Banner
      key={h.scan}
      look="err"
      action={
        <Button variant="ghost" small onClick={() => void openConnectors(ACCOUNT_OF[h.scan])}>
          Reconnect
        </Button>
      }
    >
      {`Calendar sync failed${h.scan === 'calendar:personal' ? ' (personal)' : bad.length > 1 ? ' (work)' : ''} · ${h.ok ? `Last synced ${clock(h.ok)}` : 'Never synced'}`}
    </Banner>
  ));
}
