import { useEffect, useMemo, useRef, useState } from 'react';
import { useAssistantTable, useCodex } from '../data';
import { ask, wikiAskText } from '../data/ask/ask';
import { olderClaims, pageClaims, staleClaims, proposals, ungivenPreferences } from '../data/wiki/wiki';
import { mentionsOf, type Mentions } from '../data/meetings/mentions';
import { Confirm, type ConfirmRequest, Dialog, Button, IconButton, EmptyState } from '../../ui';
import { ShowMore, capGroups, useWindow } from '../../ui/hooks/useWindow';
import { useEscapeBack, useView, wikiBack } from '../view';
import { AskBar } from './AskBar';
import { usePageEdits } from './usePageEdits';
import { useClaimAnchor } from './useClaimAnchor';
import { WikiPageHead } from './WikiPageHead';
import { ClaimGroups, OlderClaims, PendingBanner, ProposeForm } from './WikiPageParts';
import { useReview } from './Review';
import { MEMORY, memoryPage } from './shared';
import { pageTitle } from '../../../../shared/util';

export function WikiPage({ id }: { id: string }) {
  const { pages, facts, meetings } = useCodex();
  const items = useAssistantTable('items');
  const { filter } = useView();
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [claimDraft, setClaimDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const pid = id === MEMORY ? null : id;
  const page =
    id === MEMORY ? memoryPage(facts) : pages.find((p) => p.id === id && !p.deleted && p.state !== 'rejected');
  const review = useReview();
  const groups = useMemo(() => pageClaims(facts, pid), [facts, pid]);
  const older = useMemo(() => olderClaims(facts, pid), [facts, pid]);
  const stale = useMemo(() => new Set(staleClaims(facts, pid).map((f) => f.id)), [facts, pid]);
  const ungiven = useMemo(() => (pid ? undefined : ungivenPreferences(facts)), [facts, pid]);
  const total = useMemo(() => groups.reduce((n, g) => n + g.claims.length, 0), [groups]);
  const { showAll, showOlder, setShowOlder, flash } = useClaimAnchor(id, older, facts.length > 0);
  const [shown, more] = useWindow(String(pid));
  const visible = useMemo(() => capGroups(groups, showAll ? Infinity : shown, 'claims'), [groups, shown, showAll]);
  const mentions = useMemo(() => {
    const out = new Map<string, Mentions>();
    if (pid && page?.title)
      for (const g of visible)
        for (const { fact } of g.claims)
          if (fact.state !== 'proposed')
            out.set(fact.profile + fact.id, mentionsOf({ items, meetings }, fact, page.title));
    return out;
  }, [visible, items, meetings, pid, page?.title]);
  // After Approve all or Reject all the banner stays as a note, so the claims below do not jump up under the finger.
  const [decided, setDecided] = useState<string | null>(null);
  useEffect(() => {
    setDecided(null);
    setMenu(false);
    setAsking(false);
    setClaimDraft(null);
    setRenaming(null);
  }, [id]);
  const pending = useMemo(() => proposals(facts).filter((f) => (f.page_id ?? null) === pid), [facts, pid]);
  const back = wikiBack;
  useEscapeBack(back);
  const edits = usePageEdits(page, pid, filter, back);
  const saveClaim = () => {
    const text = claimDraft?.trim();
    setClaimDraft(null);
    if (pid) edits.propose(text);
    else edits.remember(text);
  };
  const rename = () => {
    const title = renaming?.trim();
    setRenaming(null);
    edits.rename(title);
  };
  return (
    <div className="wk">
      <header className="wk-head wk-page-head">
        <IconButton icon="arrow-left" label="Back" onClick={back} />
        {page && (
          <WikiPageHead
            page={page}
            isMemory={!pid}
            groups={groups}
            pending={pending}
            renaming={renaming}
            setRenaming={setRenaming}
            cancelled={edits.cancelled}
            onRename={rename}
            onPropose={() => setClaimDraft((v) => v ?? '')}
            menu={menu}
            setMenu={setMenu}
            moreBtn={moreBtn}
            onAsk={() => setAsking(true)}
            onArchive={edits.archive}
          />
        )}
      </header>
      <div className="wk-scroll">
        {!page ? (
          <EmptyState
            size="md"
            icon="book"
            area="wiki"
            title="This page is gone"
            action={<Button onClick={back}>Back</Button>}
          />
        ) : (
          <div className="wk-doc">
            <article className="wk-article">
              {claimDraft !== null && (
                <ProposeForm
                  value={claimDraft}
                  setValue={setClaimDraft}
                  save={saveClaim}
                  {...(!pid && { placeholder: 'What to remember', maxLength: 400 })}
                />
              )}
              {page.summary && <p className="wk-lede">{page.summary}</p>}
              <PendingBanner
                pending={pending}
                page={page}
                decided={decided}
                setDecided={setDecided}
                review={review}
                setConfirm={setConfirm}
              />
              <ClaimGroups
                groups={visible}
                page={pageTitle(page)}
                flash={flash}
                mentions={mentions}
                review={review}
                ungiven={ungiven}
              />
              <ShowMore shown={shown} total={total} onMore={more} />
              <OlderClaims
                older={older}
                stale={stale}
                open={showOlder}
                toggle={() => setShowOlder((v) => !v)}
                page={pageTitle(page)}
                flash={flash}
              />
              {!groups.length &&
                !older.length &&
                (pid ? (
                  <EmptyState look="line" title="No claims yet" />
                ) : (
                  <EmptyState look="line" title="Nothing remembered yet. Use Remember to add one" />
                ))}
            </article>
          </div>
        )}
      </div>
      {confirm && <Confirm {...confirm} onClose={() => setConfirm(null)} />}
      {asking && page && (
        <Dialog
          bare
          title="Ask"
          onClose={() => {
            setAsking(false);
            moreBtn.current?.focus();
          }}
        >
          <AskBar
            placeholder={`Ask about ${pageTitle(page)}`}
            onAsk={(q) => {
              const ok = ask(wikiAskText(q, pages, facts, id), page.profile);
              if (ok) setAsking(false);
              return ok;
            }}
          />
        </Dialog>
      )}
    </div>
  );
}
