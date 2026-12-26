// What a suggested memory is about, by the first kind whose words it has. One with none of them is about how you like
// to work, which has no kind: it is never held back for the others.
const KINDS: [string, RegExp][] = [
  // Something you were making, such as a deck or a course.
  [
    'one document',
    /\b(?:(?:each|every|one|drawn|comparison|training|proposed|animated) slides?|slide (?:text|labels?|copy|work|wording)|slides (?:to|free|built|before)|in the slides|(?:the|fuller|his) (?:deck|course|sketch|whiteboard)|presentations?|course (?:text|changes)|animation|template|training)\b/i,
  ],
  // A screen or a button of an app you were building.
  [
    'one app',
    /\b(?:sidebar|(?:model|status|needs you|tools) (?:sheet|card|bar)|composer|rail|sketches page|web and (?:the )?(?:phone|android)|on (?:web|the phone|android)|phone(?:'s| chat| polish)|builds list|skip button|multi-select|main chat|web type|desktop window)\b/i,
  ],
  // The plans and the work left of one project.
  [
    'one project',
    /\b(?:backlog (?:items? marked|items? done|ranking|file|should)|done backlog|spec (?:format|review|to|per|loop|file|for)|(?:a|merged|rejected|smaller) specs?|specs to|standing goal|audit|long-living|parked|migration|step \d|goal executions?)\b/i,
  ],
  [
    'numbers',
    /\b(?:spend (?:figures|analysis|rankings?)|usage (?:data|analysis|reports?|breakdowns?|pattern|priced)|budgets?|margins?|billing|cost (?:demos?|figures?)|token (?:usage|counts?|and cost))\b/i,
  ],
  ['trip', /\b(?:trips?|itinerary|museums?|metro|breakfast|day's plan|shopping)\b/i],
  ['tool', /\b(?:git|sed|CLI|terminal|plugin|server|API|PRs?|pull requests?|connectors?)\b/i],
  ['texts', /\b(?:wording|copy|writing|written|drafts?|repl(?:y|ies)|messages?|tone|words?)\b/i],
];

export const memoryKind = (text: string) => KINDS.find(([, words]) => words.test(text))?.[0] ?? null;

// The words that make what you wrote a rule.
const RULE =
  /\b(?:always|never|from now on|going forward|moving forward|every time|every project|don['\u2019]?t ever|as a rule)\b/i;
export const statesRule = (words: string) => RULE.test(words);
