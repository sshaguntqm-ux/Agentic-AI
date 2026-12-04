import "server-only";
import { query } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { User } from "@/types";

/**
 * The fixed development user. It is always resolved on the server; a user_id sent
 * by the browser (or chosen by the model) is never used.
 */
export async function getCurrentUser(): Promise<User> {
  const configured = process.env.DEMO_USER_ID?.trim();
  if (configured && !/^[1-9]\d*$/.test(configured)) {
    throw new AppError("DEMO_USER_ID in .env.local must be a positive number.", 503);
  }
  const rows = configured
    ? await query<User>("SELECT id, name, email FROM users WHERE id = ?", [Number(configured)])
    : await query<User>("SELECT id, name, email FROM users ORDER BY id LIMIT 1");
  if (!rows[0]) {
    throw new AppError("Demo user not found. Add one with db/schema.sql or check DEMO_USER_ID.", 503);
  }
  return rows[0];
}
