// The grammar of dependency sentences: "testing starts only after backend is
// done", "deployment must happen after testing", "A must be finished before B".
// Pure functions.

export type Rule =
  /** `subject` has to wait for `object`. Both are phrases naming tasks. */
  | { subject: string; object: string }
  /** Each task waits for the one before it. */
  | { chain: true };

const LEAD =
  /^(?:(?:and|also|then|finally|additionally|moreover|please|that)\b[,\s]*|(?:ensure|make sure|make certain|note|remember|keep in mind)(?: that)?\s+)+/i;

const MODAL = "(?:(?:should|must|can|will|may|shall|would|could|has to|have to|needs? to|is to|are to|is going to) )?";
const DONE = "(?: (?:(?:is|are|has been|have been|gets?|was|were|has|have) )?(?:fully |all )?(?:completed?|done|finished))?(?: first)?";
const BEGIN =
  "(?:starts?|begins?|happens?|runs?|occurs?|comes?|proceeds?|takes? place|(?:be )?(?:started|begun|done|performed|executed|run|completed))";
const NOT = "(?:cannot|can't|can not|should not|shouldn't|must not|mustn't|may not|will not|won't)";
const FINISH = "(?:(?:be )?(?:completed?|done|finished|finish)|happen|come|occur)";

interface Pattern {
  source: string;
  /** The prerequisite is written first. */
  reversed?: boolean;
  /** Only unambiguous right after a creation request. */
  creationOnly?: boolean;
}

const PATTERNS: Pattern[] = [
  { source: `^(.+?) ${NOT} (?:be )?(?:start(?:ed)?|begin|happen|run|be done|proceed)?\\s*(?:until|before|unless) (.+?)${DONE}$` },
  { source: `^(.+?) ${MODAL}(?:only )?${BEGIN} (?:only )?(?:after|once|when|following) (.+?)${DONE}$` },
  { source: `^(?:make|set) (.+?) (?:depend|dependent|wait) (?:on|for) (.+?)${DONE}$` },
  { source: `^(.+?) ${MODAL}(?:only )?(?:depends?|(?:is|are|be) dependent|relies|rely|waits?) (?:only )?(?:up)?(?:on|for) (.+?)${DONE}$` },
  { source: `^(.+?) (?:is|are) blocked by (.+?)${DONE}$` },
  { source: `^(.+?) ${MODAL}(?:requires?|follows?|comes? after|goes after) (.+?)${DONE}$` },
  { source: `^(.+?) ${MODAL}${FINISH} (?:first )?before (.+?)(?: (?:can |may )?(?:starts?|begins?|happens?))?$`, reversed: true },
  { source: "^(?:complete|finish|do) (.+?) before (?:starting |beginning |doing )?(.+)$", reversed: true, creationOnly: true },
  { source: `^(?:only )?(?:after|once|when) (.+?)${DONE}, ?(?:then )?(?:start |begin |do )?(.+)$`, reversed: true, creationOnly: true },
  { source: `^(?:(?:only )?(?:start|begin|do|run|perform) )?(.+?) (?:only )?(?:after|once) (.+?)${DONE}$`, creationOnly: true },
  { source: "^(.+?) before (.+?)$", reversed: true, creationOnly: true },
];

const CHAIN =
  /\b(?:each task depends on the (?:previous|one before)(?: one)?|(?:tasks?|they|them|these|everything)\b.*\b(?:in (?:this |that |the listed )?order|sequentially|one after (?:the )?(?:other|another)))\b/i;

/** Sentences that begin like a request to look or create are never rules. */
const OTHER_REQUEST =
  /^(?:show|list|display|view|find|get|fetch|tell|count|how|what|which|do i|are there|is there|check|search|create|add|new|remind|delete|remove|rename|assign|mark|change|update)\b/i;

const tidy = (phrase: string) =>
  phrase
    .trim()
    .replace(/^(?:the|my) /i, "")
    .replace(/ (?:only|also|then|tasks?)$/i, "")
    .replace(/ (?:tasks?|only|also)$/i, "");

export function parseRule(sentence: string, options: { creating: boolean }): Rule | null {
  const text = sentence.trim().replace(/[\s.;!]+$/, "").replace(LEAD, "");
  if (options.creating && CHAIN.test(text)) return { chain: true };
  if (OTHER_REQUEST.test(text)) return null;
  for (const { source, reversed, creationOnly } of PATTERNS) {
    if (creationOnly && !options.creating) continue;
    const match = new RegExp(source, "i").exec(text);
    if (!match) continue;
    const [first, second] = [tidy(match[1]), tidy(match[2])];
    return reversed ? { subject: second, object: first } : { subject: first, object: second };
  }
  return null;
}

const JOINT =
  /\s*(?:,\s*and(?: that)?|;|\band that|\band (?=(?:(?!\band\b)[^,])*?\b(?:must|should|cannot|can't|depends|starts|begins|happens|requires)\b))\s*/i;

/**
 * All the rules in a sentence: "A must follow B, and C depends on A" holds two.
 * Null if it is not entirely made of rules.
 */
export function parseRules(sentence: string, options: { creating: boolean }): Rule[] | null {
  const parts = sentence.split(JOINT).filter((part) => part.trim());
  const rules = parts.map((part) => parseRule(part, options));
  if (parts.length > 1 && rules.every(Boolean)) return rules as Rule[];
  // "frontend and backend must finish first" is one rule, despite its "and".
  const whole = parseRule(sentence, options);
  return whole ? [whole] : null;
}
