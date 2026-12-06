import type { Dispatch, SetStateAction } from 'react';
import {
  type ConfirmRequest,
  Banner,
  Button,
  MenuItem,
  SectionHeader,
  sectionCount,
  SplitButton,
  TextField,
} from '../../ui';
import { plural } from '../../ui/util';
import type { Fact, Page, pageClaims } from '../data/wiki/wiki';
import { rowKey } from '../data/sync';
import { pageTitle } from '../../../../shared/util';
import type { Mentions } from '../meetings/data/mentions';
import { Claim } from './Claim';
import type { useReview } from './Review';

const NO_OLD: Fact[] = [];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

type Review = ReturnType<typeof useReview>;

export function ProposeForm({
  value,
  setValue,
  save,
  placeholder,
  maxLength,
}: {
  value: string;
  setValue: (v: string | null) => void;
  save: () => void;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <div className="wk-contest-form">
      <TextField
        multiline
        autoFocus
        rows={2}
        value={value}
        aria-label="Claim"
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.stopPropagation();
            setValue(null);
          }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
        }}
      />
      <div className="wk-contest-btns">
        <Button onClick={() => setValue(null)}>Cancel</Button>
        <Button variant="primary" onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}

type BannerProps = {
  pending: Fact[];
  page: Page;
  decided: string | null;
  setDecided: (s: string) => void;
  review: Review;
  setConfirm: Dispatch<SetStateAction<ConfirmRequest | null>>;
};

export function PendingClaims({ pending, page, decided, setDecided, review, setConfirm }: BannerProps) {
  if (pending.length === 0)
    return decided ? (
      <Banner icon="check" className="wk-pending">
        {decided}
      </Banner>
    ) : null;
  const rejectAll = () =>
    setConfirm({
      title: `Reject ${plural(pending.length, 'claim')}?`,
      detail: pageTitle(page),
      action: 'Reject all',
      run: async () => {
        review.reject(pending);
        setDecided(`Rejected ${plural(pending.length, 'claim')}`);
      },
    });
  return (
    <Banner
      className="wk-pending"
      action={
        <SplitButton
          label="Approve all"
          icon="check"
          menuLabel="More review actions"
          onClick={() => {
            review.approve(pending);
            setDecided(`Approved ${plural(pending.length, 'claim')}`);
          }}
          menu={(close) => (
            <MenuItem
              icon="close"
              onClick={() => {
                close();
                rejectAll();
              }}
            >
              Reject all
            </MenuItem>
          )}
        />
      }
    >
      {`${page.state === 'proposed' ? 'New page with ' : ''}${pending.length} proposed ${pending.length === 1 ? 'claim' : 'claims'}`}
    </Banner>
  );
}

type GroupsProps = {
  groups: ReturnType<typeof pageClaims>;
  page: string;
  flash: string | null;
  mentions: Map<string, Mentions>;
  review: Review;
  ungiven?: Set<string>;
};

export function ClaimGroups({ groups, page, flash, mentions, review, ungiven }: GroupsProps) {
  return (
    <>
      {groups.map((g) => {
        const open = g.claims.filter((c) => c.fact.state === 'proposed').map((c) => c.fact);
        return (
          <section key={g.heading} id={`h-${slug(g.heading)}`} className="wk-group">
            <SectionHeader
              label={g.heading}
              count={sectionCount(g.claims.length)}
              meta={
                open.length > 1 ? (
                  <Button small variant="ghost" onClick={() => review.approve(open)}>
                    Approve {open.length}
                  </Button>
                ) : undefined
              }
            />
            <ul className="ui-group wk-list">
              {g.claims.map(({ fact, old }) => (
                <Claim
                  key={fact.profile + fact.id}
                  fact={fact}
                  old={old}
                  page={page}
                  flash={flash === fact.id}
                  mentions={mentions.get(fact.profile + fact.id)}
                  ungiven={ungiven?.has(rowKey(fact))}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

type OlderProps = {
  older: Fact[];
  stale: Set<string>;
  open: boolean;
  toggle: () => void;
  page: string;
  flash: string | null;
};

export function OlderClaims({ older, stale, open, toggle, page, flash }: OlderProps) {
  if (older.length === 0) return null;
  return (
    <section className="wk-older">
      <SectionHeader
        label="Not used by Claude"
        meta={stale.size > 0 ? `${stale.size} to confirm` : undefined}
        count={older.length}
        open={open}
        onToggle={toggle}
      />
      {open && <div className="wk-older-hint">Retired or over 90 days old. The agent does not use these.</div>}
      {open && (
        <ul className="ui-group wk-list">
          {older.map((f) => (
            <Claim
              key={f.profile + f.id}
              fact={f}
              old={NO_OLD}
              page={page}
              flash={flash === f.id}
              stale={stale.has(f.id)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
