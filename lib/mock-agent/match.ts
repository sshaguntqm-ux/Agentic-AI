// Matches the words a person uses ("frontend and backend development") to task
// titles ("Develop frontend", "Develop backend"). Pure functions.

/** Words that do not identify a task. */
const STOP_WORDS = new Set(
  "a an the of for to and task tasks is are be been has have completed complete done finished fully".split(" "),
);
/** Nouns people add that need not be in the title: "the testing phase", "design work". */
const GENERIC = new Set(["phase", "stage", "work", "activity", "step", "process", "part", "develop"]);

/** A rough stem: "testing", "tests" and "test" become the same word. */
function stem(word: string): string {
  let value = word;
  for (const suffix of ["ations", "ation", "ments", "ment", "ings", "ing", "ated", "ates", "ate", "ed", "es", "s", "e"]) {
    if (value.endsWith(suffix) && value.length - suffix.length >= 3) {
      value = value.slice(0, -suffix.length);
      break;
    }
  }
  // "planning" -> "plann" -> "plan"; applied to every word so both sides agree.
  return value.replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}

export function stems(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/\b(front|back)[- ]end\b/g, "$1end")
    .match(/[\p{L}\p{N}]+/gu);
  const significant = (words ?? []).filter((word) => !STOP_WORDS.has(word));
  // A task may be called "A" or "Done": keep the words if nothing else is left.
  return [...new Set((significant.length ? significant : (words ?? [])).map(stem))];
}

const within = (part: string[], whole: string[]) => part.length > 0 && part.every((word) => whole.includes(word));

/** Indices of the titles that best match one name. The strictest level that finds any wins. */
export function matchName(name: string, titles: string[]): number[] {
  const wanted = stems(name);
  const specific = wanted.filter((word) => !GENERIC.has(word));
  const known = titles.map(stems);
  const levels: ((title: string[]) => boolean)[] = [
    (title) => within(wanted, title) && within(title, wanted),
    (title) => within(wanted, title),
    (title) => within(specific, title),
    (title) => within(title, wanted),
  ];
  for (const level of levels) {
    const found = known.flatMap((title, index) => (level(title) ? [index] : []));
    if (found.length) return found;
  }
  return [];
}

export interface Resolution {
  found: number[];
  unknown: string[];
  /** A name that fits several titles, with their indices. */
  ambiguous?: { name: string; matches: number[] };
}

const EVERY = /^(?:all|both|each|every)(?: of)?(?: the)? /i;

/** Resolves a phrase naming one or more tasks, such as "design, backend and testing". */
export function resolveNames(phrase: string, titles: string[]): Resolution {
  const result: Resolution = { found: [], unknown: [] };
  const cleaned = phrase.trim().replace(/^(?:the|my) /i, "");
  const whole = stems(cleaned);
  // A title that itself contains "and" is matched as a whole first.
  const exact = titles.findIndex((title) => within(whole, stems(title)) && within(stems(title), whole));
  if (exact >= 0) return { found: [exact], unknown: [] };

  const parts = cleaned
    .replace(EVERY, "")
    .split(/\s*(?:,|&|\+|\band\b|\bas well as\b|\bplus\b)\s*/i)
    .map((part) => part.trim().replace(/^(?:the|my) /i, ""))
    .filter(Boolean);
  // "frontend and backend development": the last noun is shared by the earlier parts.
  const shared = parts.at(-1)?.split(" ").slice(1).join(" ");
  for (const [index, part] of parts.entries()) {
    let matches = shared && index < parts.length - 1 ? matchName(`${part} ${shared}`, titles) : [];
    if (matches.length !== 1) matches = matchName(part, titles);
    if (!matches.length) result.unknown.push(part);
    else if (matches.length === 1 || EVERY.test(cleaned)) result.found.push(...matches);
    else result.ambiguous = { name: part, matches };
  }
  result.found = [...new Set(result.found)];
  return result;
}
