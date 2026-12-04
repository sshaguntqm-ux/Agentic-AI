// Zod schemas shared by the browser forms, the API routes and the agent tools.
// This module must stay free of server-only imports.
import { z } from "zod";
import { DUE_FILTERS, PRIORITIES, STATUSES } from "@/types";

export const LIMITS = {
  title: 255,
  description: 5000,
  search: 100,
  message: 4000,
  assignee: 100,
  durationDays: 3650,
  dependencies: 30,
} as const;

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Normalises "YYYY-MM-DD" or "YYYY-MM-DD HH:mm[:ss]" to "YYYY-MM-DD HH:mm:ss".
 * A date without a time means "by the end of that day". Returns null if invalid.
 */
export function normalizeDateTime(value: string): string | null {
  const match = DATE_TIME.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h = "23", mi = "59", s = "00"] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const check = new Date(Date.UTC(year, month - 1, day));
  const realDate =
    year >= 1000 &&
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day;
  if (!realDate || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
}

export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format YYYY-MM-DD.")
  .refine((v) => normalizeDateTime(v) !== null, "Enter a valid date.");

const dueDateSchema = z
  .union([z.string(), z.null()], { error: "Enter a valid due date." })
  .transform((value, ctx) => {
    if (value === null || value.trim() === "") return null;
    const normalized = normalizeDateTime(value);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Enter a valid due date (YYYY-MM-DD, optionally with HH:mm)." });
      return z.NEVER;
    }
    return normalized;
  });

const titleSchema = z
  .string({ error: "Title is required." })
  .trim()
  .min(1, "Title is required.")
  .max(LIMITS.title, `Title must be ${LIMITS.title} characters or fewer.`);

const descriptionSchema = z
  .union([z.string(), z.null()], { error: "Description must be text." })
  .transform((v) => v?.trim() || null)
  .refine(
    (v) => v === null || v.length <= LIMITS.description,
    `Description must be ${LIMITS.description} characters or fewer.`,
  );

const prioritySchema = z.enum(PRIORITIES, { error: "Priority must be low, medium or high." });
const statusSchema = z.enum(STATUSES, { error: "Status must be pending, in_progress or completed." });

const durationSchema = z
  .number({ error: "Duration must be a number of days." })
  .int("Duration must be a whole number of days.")
  .min(1, "Duration must be at least 1 day.")
  .max(LIMITS.durationDays, `Duration cannot exceed ${LIMITS.durationDays} days.`)
  .nullable();

const assigneeSchema = z
  .union([z.string(), z.null()], { error: "Assignee must be text." })
  .transform((v) => v?.trim() || null)
  .refine((v) => v === null || v.length <= LIMITS.assignee, `Assignee must be ${LIMITS.assignee} characters or fewer.`);

export const taskCreateSchema = z.object({
  title: titleSchema,
  description: descriptionSchema.optional().transform((v) => v ?? null),
  priority: prioritySchema.default("medium"),
  status: statusSchema.default("pending"),
  due_date: dueDateSchema.optional().transform((v) => v ?? null),
  // No default: a form that does not send these must not erase them on update.
  duration_days: durationSchema.optional(),
  assignee: assigneeSchema.optional(),
});

/** Partial update: only the supplied fields change. Unknown keys such as user_id are dropped. */
export const taskUpdateSchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    priority: prioritySchema.optional(),
    status: statusSchema.optional(),
    due_date: dueDateSchema.optional(),
    duration_days: durationSchema.optional(),
    assignee: assigneeSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Provide at least one field to update.");

export const taskFiltersSchema = z.object({
  search: z.string().trim().max(LIMITS.search, "Search text is too long.").optional(),
  status: statusSchema.optional(),
  priority: prioritySchema.optional(),
  due: z.enum(DUE_FILTERS, { error: "Unknown due date filter." }).optional(),
  due_date: dateOnlySchema.optional(),
});

export const idSchema = z.coerce
  .string()
  .regex(/^[1-9]\d{0,9}$/, "Invalid ID.")
  .transform(Number)
  .refine((n) => n <= 2147483647, "Invalid ID.");

export const agentRequestSchema = z.object({
  message: z
    .string({ error: "Enter an instruction." })
    .trim()
    .min(1, "Enter an instruction.")
    .max(LIMITS.message, `Instruction must be ${LIMITS.message} characters or fewer.`),
});

/** The task picked in answer to a paused plan's "which task?" question. */
export const agentChoiceSchema = z.object({
  run_id: idSchema,
  task_id: idSchema,
});

export const confirmationSchema = z.object({
  id: idSchema,
  decision: z.enum(["approve", "reject"]),
});

/** First error message per field, for showing below form inputs. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? String(issue.path[0]) : "form";
    result[key] ??= issue.message;
  }
  return result;
}
