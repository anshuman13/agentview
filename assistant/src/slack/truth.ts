import type { Database } from 'bun:sqlite';
import { z } from 'zod';
import { readJson } from '../thread/card.js';

// A draft only says that something was done when Mordin has a record of it. The words are looked for here and not left to
// the prompt: one without a record becomes what will be done. Words this list does not know are kept as they are.

// The verb, then its past and its participle where they differ.
const ENGLISH = `ask asked|send sent|add added|invite invited|check checked|look looked|share shared|tell told|fix fixed
  update updated|create created|book booked|order ordered|forward forwarded|message messaged|ping pinged|email emailed
  call called|write wrote written|grant granted|enable enabled|approve approved|request requested|file filed|open opened
  merge merged|deploy deployed|review reviewed|talk talked|speak spoke spoken|raise raised|submit submitted|pay paid
  upload uploaded|schedule scheduled|remove removed|give gave given|move moved|change changed|confirm confirmed
  pass passed|do did done|make made|start started|finish finished|reach reached|assign assigned|post posted
  reply replied|answer answered|escalate escalated|verify verified|test tested`;
const NORWEGIAN = `spørre spurte spurt|sende sendte sendt|legge la lagt|invitere inviterte invitert|sjekke sjekket
  dele delte delt|fikse fikset|oppdatere oppdaterte oppdatert|gi ga gitt|gjøre gjorde gjort|bestille bestilte bestilt
  booke booket|ringe ringte ringt|skrive skrev skrevet|be ba bedt|lage laget|opprette opprettet
  godkjenne godkjente godkjent|svare svarte svart`;

const verbs = (list: string) =>
  list
    .split(/[|\n]/)
    .map((v) => v.trim().split(' '))
    .map(([base, past, done = past]) => ({ base, past, done }));
type Verb = ReturnType<typeof verbs>[number];

const baseOf = (list: Verb[]) => new Map(list.flatMap((v) => [v.past, v.done].map((form) => [form, v.base] as const)));
const EN = baseOf(verbs(ENGLISH));
const NO = baseOf(verbs(NORWEGIAN));
const any = (words: Iterable<string>) => `(?:${[...words].sort((a, b) => b.length - a.length).join('|')})`;

const EN_DONE = any(EN.keys());
const NO_DONE = any(NO.keys());
// What only means an action when nobody is named: "Asked Alan", but not "Updated plan attached".
const EN_ACTS = '(?:asked|sent|added|invited|told|pinged|messaged|emailed|checked|fixed|booked)';
const EN_NOW = '(?:just|already|now|also)';
const NO_NOW = '(?:nettopp|allerede|nå|også)';
const start = '(?<![\\p{L}\\p{N}])';
const end = '(?![\\p{L}\\p{N}])';
// "Once I have asked Alan" tells what comes, not what was done.
const EN_LATER = '(?<!\\b(?:if|when|once|after|until|before|unless)\\s)';
const NO_LATER = `(?<!${start}(?:hvis|når|om|før|til|etter at)\\s)`;

const re = (source: string) => new RegExp(source, 'giu');
type Rule = { find: RegExp; put: (...groups: string[]) => string };
const base = (map: Map<string, string>, form: string) => map.get(form.toLowerCase()) ?? form;
const cased = (like: string, text: string) =>
  /^\p{Lu}/u.test(like) ? text.charAt(0).toUpperCase() + text.slice(1) : text;

const RULES: Rule[] = [
  {
    find: re(
      `${EN_LATER}${start}(I|we)(?:(?:['’]ve|\\s+have)(?:\\s+${EN_NOW})*|(?:\\s+${EN_NOW})+)?\\s+(${EN_DONE})${end}`,
    ),
    put: (who, did) => `${who} will ${base(EN, did)}`,
  },
  {
    find: re(`(?:['’](?:ve|s)|\\s+has|\\s+have)(?:\\s+${EN_NOW})*\\s+been\\s+(${EN_DONE})${end}`),
    put: (did) => ` will be ${did}`,
  },
  {
    find: re(`(?:['’]re|\\s+is|\\s+are)(?:\\s+${EN_NOW})*\\s+(sent|added|invited|asked|done)${end}`),
    put: (did) => ` will be ${did}`,
  },
  {
    find: re(`(?<=^|[.!?\\n]\\s*)(${EN_NOW}\\s+${EN_DONE}|${EN_ACTS}(?=\\s+\\p{L}))${end}`),
    put: (did) => cased(did, `will ${base(EN, did.split(/\s+/).at(-1) ?? did)}`),
  },
  { find: re(`(?<=^|[.!?\\n]\\s*)((?:all )?done)(?=\\s*(?:[.!,]|$))`), put: (did) => cased(did, 'will do') },
  {
    find: re(`${start}(har)\\s+(jeg|vi)(?:\\s+${NO_NOW})*\\s+(${NO_DONE})${end}`),
    put: (has, who, did) => `${cased(has, 'skal')} ${who} ${base(NO, did)}`,
  },
  {
    find: re(`${NO_LATER}${start}(jeg|vi)(?:\\s+har)?(?:\\s+${NO_NOW})*\\s+(${NO_DONE})${end}`),
    put: (who, did) => `${who} skal ${base(NO, did)}`,
  },
  {
    find: re(`${start}(?:er|har blitt)(?:\\s+${NO_NOW})*\\s+(sendt|lagt til|invitert|delt|bestilt)${end}`),
    put: (did) => `blir ${did}`,
  },
];
// "I will ask Alan and sent": the second verb follows the first.
const EN_SECOND = re(`(\\s+and\\s+)(?:(?:${EN_NOW}|then)\\s+)?(${EN_DONE})${end}`);
const NO_SECOND = re(`(\\s+og\\s+)(${NO_DONE})${end}`);

// What is still to come was not yesterday.
const PAST = re(`\\s+(?:yesterday|earlier today|this morning|last week|i går|i morges|forrige uke)${end}`);

// The text with every claim that `known` does not allow turned into what will be done.
export function onlyTrue(text: string, known: (claim: string) => boolean = () => false): string {
  return text.replace(/[^.!?\n]+[.!?\n]*\s*/g, (sentence) => {
    let changed = false;
    let out = sentence;
    for (const { find, put } of RULES)
      out = out.replace(find, (claim: string, ...rest: unknown[]) => {
        if (known(claim.trim())) return claim;
        changed = true;
        return put(
          ...rest
            .slice(
              0,
              rest.findIndex((r) => typeof r === 'number'),
            )
            .map((r) => String(r ?? '')),
        );
      });
    if (!changed) return sentence;
    return out
      .replace(PAST, '')
      .replace(EN_SECOND, (all: string, and: string, did: string) =>
        known(all.trim()) ? all : `${and}${base(EN, did)}`,
      )
      .replace(NO_SECOND, (all: string, and: string, did: string) =>
        known(all.trim()) ? all : `${and}${base(NO, did)}`,
      );
  });
}

export const TRUE_MAIL =
  'Never write that I or anyone did something (asked, sent, added, checked, looked at) unless a message or ask_context shows it. Then give it in records, with the words of the draft and the exact words that show it. Otherwise write what I will do, like "I will ask Alan", in the draft and in each of the solutions.';
export const TRUE_STEP = `${TRUE_MAIL} When the reply waits on a question to one other person, give it in ask_first with that person's Slack id, so I can ask them before I reply.`;

export const Proof = z.object({
  says: z.string().describe('The words of the draft that say it was done, like "I asked Alan"'),
  record: z.string().describe('The exact words of the message or the ask_context line that show it'),
});
export type Proof = z.infer<typeof Proof>;

export const AskFirst = z.object({
  who: z.string().describe('First name of who to ask, as Slack shows it'),
  id: z.string().describe('Their Slack user id, like U0123ABC'),
  question: z.string().describe('The message to them, in my voice, that they understand without the thread'),
  will: z.string().describe('The words of the draft that say I will ask, exactly, like "I will ask Alan"'),
  did: z.string().describe('The same words once I have asked, like "I asked Alan"'),
});
// Kept as JSON in the item's ask_first. at is when it was asked.
export type AskFirst = z.infer<typeof AskFirst> & { at?: number };

const MIN_RECORD = 12;
const plain = (t: string) =>
  t
    .replace(/\\[nt"]/g, ' ')
    .replace(/["\s]+/g, ' ')
    .trim()
    .toLowerCase();

// Knows a claim whose record is in what the tools gave back, so one the model made up does not count.
export function recordsIn(proofs: Proof[], results: string) {
  const seen = plain(results);
  const says = proofs
    .filter((p) => plain(p.record).length >= MIN_RECORD && seen.includes(plain(p.record)))
    .map((p) => plain(p.says));
  return (claim: string) => says.some((s) => s.includes(plain(claim)));
}

// Knows what the user wrote: in the draft as it stands, or in the line that changes it.
export function saidIn(...texts: string[]) {
  const mine = plain(texts.join(' '));
  return (claim: string) => mine.includes(plain(claim));
}

type Drafted = {
  draft?: string;
  solutions?: { label: string; draft: string }[];
  records?: Proof[];
  tier?: 'answer' | 'hold' | 'escalate';
  steps?: { text: string; done: boolean }[];
  ask_first?: AskFirst;
};

// Reading is a step Mordin does itself while it scans.
const READING = /\b(check|look|review|verif)\w*/i;

// An ask as it may be shown and sent. One that had to be changed, or that waits on a question, is never sent by itself.
export function truthful<A extends Drafted>(ask: A, results: string, me = ''): A {
  const known = recordsIn(ask.records ?? [], results);
  const fix = (t: string) => onlyTrue(t, known);
  const draft = ask.draft && fix(ask.draft);
  const solutions = ask.solutions?.map((s) => ({ ...s, draft: fix(s.draft) }));
  const first = ask.ask_first;
  const shown = draft || solutions?.[0]?.draft || '';
  const valid =
    first && /^U[A-Z0-9]+$/.test(first.id) && first.id !== me && first.question.trim() && first.will.trim()
      ? shown.includes(first.will) && first.did.trim()
      : false;
  const changed = draft !== ask.draft || (solutions ?? []).some((s, i) => s.draft !== ask.solutions?.[i]?.draft);
  return {
    ...ask,
    draft,
    solutions,
    ask_first: valid ? { ...first, question: onlyTrue(first?.question ?? '', known) } : undefined,
    tier: ask.tier === 'answer' && (changed || valid) ? 'hold' : ask.tier,
    steps: ask.steps?.map((s) =>
      s.done && !READING.test(s.text) && fix(s.text) !== s.text ? { text: fix(s.text), done: false } : s,
    ),
  };
}

export const askFirstOf = (db: Database, profile: string, id: string) => {
  const row = db
    .prepare(
      "SELECT draft, solutions, ask_first, updated_at FROM items WHERE profile = ? AND id = ? AND deleted = 0 AND source = 'slack' AND status IN ('suggested', 'open')",
    )
    .get(profile, id) as {
    draft: string | null;
    solutions: string | null;
    ask_first: string | null;
    updated_at: number;
  } | null;
  const first = readJson<AskFirst>(row?.ask_first ?? null);
  return row && first?.id && first.will && first.did && first.question ? { row, first: first as AskFirst } : null;
};
