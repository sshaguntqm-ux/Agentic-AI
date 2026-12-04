// The agent's vocabulary. A phrase is understood by picking out the concepts in it
// (status, priority, ranking, deadline, reference ...) wherever they appear. Words
// that belong to no concept are returned, so nothing is silently ignored.
import type { Selector, TaskQuery } from "@/lib/mock-agent/types";
import type { DeadlineWindow, Priority, TaskStatus } from "@/types";

export const PRIORITY_WORD = "(high|medium|low)";
export const STATUS_WORD =
  "(completed?|done|finished|pending|to[- ]?do|not started|in[- ]progress|started|ongoing)";

export function toStatus(word: string): TaskStatus {
  const value = word.toLowerCase().replace("-", " ");
  if (/^(completed?|done|finished)$/.test(value)) return "completed";
  if (/^(in progress|started|ongoing)$/.test(value)) return "in_progress";
  return "pending";
}

type Entry<T> = [T, RegExp];

const RANKINGS: Entry<Selector>[] = [
  ["highest", /\b(?:highest|top|greatest|biggest|maximum)(?:[- ]priority)?\b|\bmost (?:important|urgent|critical|pressing)\b/gi],
  ["lowest", /\b(?:lowest|minimum|smallest)(?:[- ]priority)?\b|\bleast (?:important|urgent|critical|pressing)\b/gi],
];

const PRIORITIES: Entry<Priority>[] = [
  ["high", /\bhigh(?:[- ]priority| importance)\b|\bpriority (?:is |of |set to )?high\b|\b(?:urgent|important|critical)\b/gi],
  ["medium", /\b(?:medium|normal)[- ]priority\b|\bpriority (?:is |of |set to )?medium\b/gi],
  ["low", /\blow(?:[- ]priority| importance)\b|\bpriority (?:is |of |set to )?low\b/gi],
];

/** Order matters: "still need to complete" must be read before "complete". */
const STATUSES: Entry<TaskStatus | "open">[] = [
  [
    "open",
    /\b(?:un[- ]?finished|incomplete|uncompleted|outstanding|open|active|remaining|(?:not|aren't|isn't|haven't been|hasn't been) (?:yet )?(?:been )?(?:completed?|done|finished)(?: yet)?|(?:(?:still )?(?:need|needs|have|has|got|yet|left) to|(?:left )?to be) (?:be )?(?:completed?|do|done|finish(?:ed)?)|(?:still )?left(?: to (?:do|complete|finish))?)\b/gi,
  ],
  ["pending", /\b(?:pending|not (?:yet )?(?:been )?started|waiting)\b/gi],
  ["in_progress", /\b(?:in[- ]progress|ongoing|underway|started|(?:currently )?(?:being )?work(?:ed|ing) on)\b/gi],
  ["completed", /\b(?:completed|complete|done|finished|closed)\b/gi],
];

const WINDOWS: Entry<DeadlineWindow>[] = [
  ["overdue", /\b(?:over[- ]?due|past(?: their| the| its)? (?:due(?: date)?|deadline)|late|missed (?:their |the )?deadlines?)\b/gi],
  ["today", /\b(?:today(?:'s)?|tonight)\b/gi],
  ["tomorrow", /\btomorrow(?:'s)?\b/gi],
  [
    "week",
    /\b(?:upcoming|coming up|soon|(?:(?:in|within|over|for|during) )?(?:the )?(?:next|coming) (?:7|seven) days|(?:this|next|the coming) week)\b/gi,
  ],
];

const ASSIGNED = /\b(?:(?:that|which) (?:are |is )?)?(?:assigned to|owned by)\s+(.+)$/i;
const SEARCH = /\b(?:(?:that|which) (?:are |is )?)?(?:about|containing|matching|mentioning|related to|relating to|regarding|called|named|titled|with the (?:word|keyword))\s+(.+)$/i;
const INCLUDE_COMPLETED = /\b(?:including|include|with) (?:the )?completed(?: (?:ones|tasks))?(?: too| as well)?\b/i;
const DEADLINE_WORD = /\b(?:deadlines?|due(?: dates?)?)\b/gi;
const COUNT = /\b(?:how many|(?:the )?(?:total )?number of|count(?: of)?|total)\b/gi;
const BACK_REFERENCE = /\b(?:them|those|these|they|their|it|its|one|ones)\b/i;
const PLURAL = /\b(?:tasks|todos|to-dos|items|things|ones|them|those|these|all|every|each|everything)\b/i;
const TASK_WORD = /\b(?:tasks?|todos?|to-dos?|lists?|items?|things?|work|everything|priority|priorities|status|ones?|them|those|these)\b/i;

/** Words that add no condition to a request about tasks. */
const FILLER = new Set(
  (
    "a about again all also am among an and any are as at be been being can could current currently date dates " +
    "do does entire every everything far for from full get give got have having i i've i'm in is it item items its " +
    "just latest let list lists marked me my new now of on one ones only or order other out own please priority " +
    "priorities remaining right see set should show so some status still task tasks tell than that the their them " +
    "then there these they thing things those to to-do todo todos top up updated us was what what's whats which " +
    "who whole will with work would yet you your"
  ).split(" "),
);

export interface Concepts {
  query: TaskQuery;
  statuses: (TaskStatus | "open")[];
  priorities: Priority[];
  windows: DeadlineWindow[];
  ranking?: Selector;
  includeCompleted: boolean;
  mentionsDeadline: boolean;
  counting: boolean;
  refersBack: boolean;
  plural: boolean;
  mentionsTasks: boolean;
  /** Words that matched no concept, in their original order. */
  unknown: string[];
}

export function extractConcepts(phrase: string, options: { search: boolean }): Concepts {
  let rest = phrase;
  const take = (pattern: RegExp) => {
    const stripped = rest.replace(pattern, " ");
    const found = stripped !== rest;
    rest = stripped;
    return found;
  };
  const takeAll = <T>(entries: Entry<T>[]) => entries.filter(([, pattern]) => take(pattern)).map(([value]) => value);

  const includeCompleted = take(INCLUDE_COMPLETED);
  let assignee: string | undefined;
  const assigned = options.search ? ASSIGNED.exec(rest) : null;
  if (assigned) {
    assignee = assigned[1].replace(/ (?:tasks?|todos?)$/i, "").trim();
    rest = rest.slice(0, assigned.index);
  }
  let search: string | undefined;
  const searched = options.search ? SEARCH.exec(rest) : null;
  if (searched) {
    search = searched[1].replace(/ (?:tasks?|todos?)$/i, "").trim();
    rest = rest.slice(0, searched.index);
  }
  const flags = {
    refersBack: BACK_REFERENCE.test(rest),
    plural: PLURAL.test(rest),
    mentionsTasks: TASK_WORD.test(rest),
  };
  const counting = take(COUNT);
  const rankings = takeAll(RANKINGS);
  const priorities = takeAll(PRIORITIES);
  const statuses = takeAll(STATUSES);
  const windows = takeAll(WINDOWS);
  const mentionsDeadline = take(DEADLINE_WORD);
  const unknown = rest.split(/[\s,.:;!?]+/).filter((word) => word && !FILLER.has(word.toLowerCase()));

  return {
    query: { status: statuses[0], priority: priorities[0], search, assignee },
    statuses,
    priorities,
    windows,
    ranking: rankings[0],
    includeCompleted,
    mentionsDeadline,
    counting,
    ...flags,
    unknown,
  };
}

/** Drops empty fields so that two descriptions of the same group compare equal. */
export function compactQuery(query: TaskQuery): TaskQuery {
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as TaskQuery;
}
