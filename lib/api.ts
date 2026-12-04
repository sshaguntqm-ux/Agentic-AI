import "server-only";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { AppError, toPublicError } from "@/lib/errors";
import { fieldErrors, idSchema } from "@/lib/validation";

const MAX_BODY_LENGTH = 100_000;

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

export function fail(error: unknown) {
  const { message, status, fields } = toPublicError(error);
  return NextResponse.json({ success: false, error: { message, fields } }, { status });
}

export function parse<T extends z.ZodType>(schema: T, input: unknown, message = "Please correct the highlighted fields."): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = fieldErrors(result.error);
  throw new AppError(fields.form ?? Object.values(fields)[0] ?? message, 400, fields);
}

export function parseTaskId(raw: string): number {
  return parse(idSchema, raw);
}

/**
 * Requiring application/json means another website cannot post here with a plain
 * cross-origin form: the browser must send a preflight, which is not allowed.
 */
export async function readJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new AppError("Send the request as application/json.", 415);
  }
  const text = await request.text();
  if (text.length > MAX_BODY_LENGTH) throw new AppError("The request is too large.", 413);
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("The request body is not valid JSON.", 400);
  }
}
