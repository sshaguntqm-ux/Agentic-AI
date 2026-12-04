// Rule-based language understanding. There is no language model here: an
// instruction is split into clauses and each clause is read with the grammar and
// vocabulary in this folder. Pure functions: no database access.
import { findCreationBlock, toBatch } from "@/lib/mock-agent/creation";
import { parseRule } from "@/lib/mock-agent/dependencies";
import { normalize, type NormalizedText } from "@/lib/mock-agent/normalize";
import { isCreateCommand, parseCreate } from "@/lib/mock-agent/parse-create";
import { parseQuery } from "@/lib/mock-agent/parse-query";
import { parseUpdate } from "@/lib/mock-agent/parse-update";
import { splitClauses } from "@/lib/mock-agent/segment";
import type { Operation } from "@/lib/mock-agent/types";

const DELETE_COMMAND = /^(?:delete|remove|erase|discard|trash|drop|get rid of)\b/i;
const HELP = /^(?:help|help me|hi|hello|hey|what can you do|what can i (?:ask|say)(?: you)?|how (?:do you|does this) work)$/i;
const TRAILING_WORDS = /(?:,? (?:too|as well|for me|please))+$/i;

/** Reads the single action in one clause. The order of the checks matters. */
export function interpretClause(normalized: NormalizedText, now: Date): Operation {
  if (HELP.test(normalized.text)) return { kind: "help" };
  // A title may end in "for me", so creation reads the clause untrimmed.
  if (isCreateCommand(normalized.text)) {
    const created = parseCreate(normalized, now);
    // A task that waits for others goes through the same checks as a list.
    return created.kind === "create" && created.needs.length
      ? toBatch([{ input: created.input, hasPriority: true, needs: created.needs }], [], normalized)
      : created;
  }

  const clause = { ...normalized, text: normalized.text.replace(TRAILING_WORDS, "") };
  const rule = parseRule(clause.text, { creating: false });
  if (rule && "subject" in rule) {
    return { kind: "link", subject: clause.restore(rule.subject), prerequisites: clause.restore(rule.object) };
  }
  const update = parseUpdate(clause, now);
  // "remove the due date of X" is an update; any other "remove ..." is a deletion.
  if (update?.kind === "update") return update;
  if (DELETE_COMMAND.test(clause.text)) return { kind: "delete" };
  if (update) return update;

  return parseQuery(clause) ?? { kind: "unsupported" };
}

export interface ParsedClause {
  /** The part of the instruction this operation came from. */
  text: string;
  operation: Operation;
}

export function readInstruction(instruction: string, now: Date = new Date()): ParsedClause[] {
  const normalized = normalize(instruction);
  const read = (text: string) =>
    splitClauses(text).map((clause) => ({
      text: normalized.requote(clause),
      operation: interpretClause({ ...normalized, text: clause }, now),
    }));

  // A task list spans several lines, so it is taken out before splitting into clauses.
  const block = findCreationBlock(normalized, now);
  const clauses: ParsedClause[] = block
    ? [...read(block.before), { text: block.text, operation: block.operation }, ...read(block.after)]
    : read(normalized.text);
  return clauses.length ? clauses : [{ text: "", operation: { kind: "unsupported" } }];
}
