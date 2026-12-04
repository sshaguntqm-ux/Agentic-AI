/** An error whose message is safe to show to the user. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

const DATABASE_MESSAGES: Record<string, string> = {
  ECONNREFUSED: "Cannot connect to MySQL. Make sure the MySQL server is running.",
  ETIMEDOUT: "The database connection timed out.",
  ER_ACCESS_DENIED_ERROR: "MySQL rejected the login. Check DB_USER and DB_PASSWORD in .env.local.",
  ER_DBACCESS_DENIED_ERROR: "This MySQL user cannot access the configured database.",
  ER_BAD_DB_ERROR: "The configured database does not exist. Check DB_NAME in .env.local.",
  ER_NO_SUCH_TABLE: "A required table is missing. Run db/schema.sql and db/migrations in MySQL Workbench.",
  ER_BAD_FIELD_ERROR: "A table is missing a column. Run the scripts in db/migrations (see README).",
};

/** Converts any thrown value into a message that leaks no internals. */
export function toPublicError(error: unknown): { message: string; status: number; fields?: Record<string, string> } {
  if (error instanceof AppError) {
    return { message: error.message, status: error.status, fields: error.fields };
  }
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  console.error(error);
  if (DATABASE_MESSAGES[code]) return { message: DATABASE_MESSAGES[code], status: 503 };
  if (code.startsWith("ER_") || code.startsWith("PROTOCOL_")) {
    return { message: "A database error occurred. See the server log for details.", status: 500 };
  }
  return { message: "Something went wrong. Please try again.", status: 500 };
}
