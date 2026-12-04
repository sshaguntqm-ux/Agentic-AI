/** Quoted text is set aside so that rules never match words inside it. */
export interface NormalizedText {
  /** The cleaned instruction, with each quoted passage replaced by a token. */
  text: string;
  /** Puts quoted passages back (without their quote marks). */
  restore: (value: string) => string;
  /** Puts quoted passages back with quote marks, to rebuild an instruction. */
  requote: (value: string) => string;
}

const TOKEN = /⟦(\d+)⟧/g;

// An apostrophe inside a word (tomorrow's, mum's) is not a quote mark.
const QUOTED = /"([^"]+)"|(?<![\p{L}\p{N}])'([^']+)'(?![\p{L}\p{N}])/gu;

export const POLITE_PREFIX =
  /^(?:(?:hi|hey|hello|ok|okay)\b[,!]?\s+|please\s+|kindly\s+|(?:can|could|would|will) you\s+(?:please\s+)?|i (?:want|need|would like) (?:you )?to\s+|i'd like (?:you )?to\s+|let's\s+)+/i;

const POLITE_SUFFIX = /(?:,\s*(?:please|thanks|thank you)|\s+please)$/i;

export function normalize(input: string): NormalizedText {
  const quotes: string[] = [];
  const text = input
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[⟦⟧]/g, "")
    .replace(QUOTED, (_match, double: string | undefined, single: string | undefined) => {
      quotes.push((double ?? single)!);
      return `⟦${quotes.length - 1}⟧`;
    })
    // Line breaks are kept: they may separate two instructions.
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .trim()
    .replace(/[\s.!?;]+$/, "")
    .replace(POLITE_PREFIX, "")
    .replace(POLITE_SUFFIX, "")
    .trim();

  return {
    text,
    restore: (value) => value.replace(TOKEN, (_m, i: string) => quotes[Number(i)] ?? ""),
    requote: (value) => value.replace(TOKEN, (_m, i: string) => `"${quotes[Number(i)] ?? ""}"`),
  };
}

export const hasToken = (value: string) => new RegExp(TOKEN.source).test(value);

export const firstToken = (value: string) => new RegExp(TOKEN.source).exec(value)?.[0];

export const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
