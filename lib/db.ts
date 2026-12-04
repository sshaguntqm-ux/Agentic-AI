import "server-only";
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { AppError } from "@/lib/errors";

export type SqlValue = string | number | null;

// Reuse one pool across hot reloads so development does not exhaust connections.
const globalForDb = globalThis as unknown as { mysqlPool?: Pool };

function createPool(): Pool {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_USER) {
    throw new AppError("Database is not configured. Set DB_USER and DB_PASSWORD in .env.local.", 503);
  }
  return mysql.createPool({
    host: DB_HOST || "127.0.0.1",
    port: Number(DB_PORT) || 3306,
    user: DB_USER,
    password: DB_PASSWORD ?? "",
    database: DB_NAME || "smart_task_manager",
    connectionLimit: 10,
    waitForConnections: true,
    connectTimeout: 10_000,
    charset: "utf8mb4",
    // Return DATETIME/TIMESTAMP as stored, with no time zone conversion.
    dateStrings: true,
  });
}

function getPool(): Pool {
  return (globalForDb.mysqlPool ??= createPool());
}

// Every statement is a prepared statement: values are never concatenated into SQL.

export async function query<T>(sql: string, params: SqlValue[] = [], connection?: PoolConnection): Promise<T[]> {
  const [rows] = await (connection ?? getPool()).execute<RowDataPacket[]>(sql, params);
  return rows as T[];
}

export async function execute(sql: string, params: SqlValue[] = [], connection?: PoolConnection): Promise<ResultSetHeader> {
  const [result] = await (connection ?? getPool()).execute<ResultSetHeader>(sql, params);
  return result;
}

export async function transaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
