// A chat as a list, one row per prompt: what was asked and what came of it.
import type { ChatEvent } from '../protocol.js';
import { editCount, stripRound } from '../workspace/edits.js';

export type OutlineRow = {
  id: string;
  at: number;
  text: string;
  outcome: string;
  // Claude's question still waits for an answer.
  asked: boolean;
  // The prompt asks something, or Claude asked something in its turn.
  question: boolean;
  files: number;
};

const PROMPT_MAX = 200;
const OUTCOME_MAX = 100;
const MARK = /\[(Image|File): [^\]]+\]/g;
const ASK =
  /^(what|when|who|whom|why|how|which|where|did|does|is|are|was|were|can|could|should|will|would|summari[sz]e|explain)\b/i;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function promptText(text: string) {
  const words = text.replace(MARK, ' ').replace(/\s+/g, ' ').trim();
  return clip(words || /\[(Image|File): /.exec(text)?.[1] || 'Message', PROMPT_MAX);
}

// The same rule as the ask boxes; shared/fixtures/question.json.
export const isQuestion = (text: string) => text.trimEnd().endsWith('?') || ASK.test(text.trim());

const replyLine = (text: string) =>
  stripRound(text)
    .trim()
    .split('\n')[0]
    .replace(/^[#>*\-\s]+/, '')
    .replace(/\*\*|`/g, '')
    .trim();

const askedText = (input: Record<string, unknown>) => {
  const first = Array.isArray(input.questions) ? (input.questions[0] as { question?: unknown } | undefined) : undefined;
  return typeof first?.question === 'string' ? first.question.trim() : '';
};

class Turn {
  private done = new Set<string>();
  private paths = new Set<string>();
  private reply = '';
  private ask = '';
  private open = false;

  constructor(
    private id: string,
    private at: number,
    private prompt: string,
  ) {}

  say(text: string) {
    this.reply = replyLine(text) || this.reply;
  }

  use(e: Extract<ChatEvent, { kind: 'tool_use' }>, result: { isError: boolean } | undefined) {
    if (!result?.isError && editCount(e.name, e.input) && typeof e.input.file_path === 'string')
      this.paths.add(e.input.file_path);
    if (e.parent) return;
    if (e.name.endsWith('__set_status') && typeof e.input.done === 'string') {
      const line = e.input.done.trim().replace(/\.$/, '');
      if (line) this.done.add(line);
    }
    if (e.name === 'AskUserQuestion') {
      this.ask = askedText(e.input);
      this.open = !result;
    }
  }

  row(): OutlineRow {
    const asked = this.ask ? `Claude asked: ${this.ask}` : '';
    const outcome = this.open && asked ? asked : [...this.done].join(' · ') || this.reply || asked;
    return {
      id: this.id,
      at: this.at,
      text: promptText(this.prompt),
      outcome: clip(outcome, OUTCOME_MAX),
      asked: this.open && !!asked,
      question: !!asked || isQuestion(promptText(this.prompt)),
      files: this.paths.size,
    };
  }
}

export function outline(events: ChatEvent[]): OutlineRow[] {
  const results = new Map<string, { isError: boolean }>();
  for (const e of events) if (e.kind === 'tool_result') results.set(e.toolUseId, e);
  const turns: Turn[] = [];
  for (const e of events) {
    if (e.kind === 'user') turns.push(new Turn(e.id, e.at, e.text));
    else if (e.kind === 'assistant' && !e.parent) turns.at(-1)?.say(e.text);
    else if (e.kind === 'tool_use') turns.at(-1)?.use(e, results.get(e.id));
  }
  return turns.map((t) => t.row());
}
