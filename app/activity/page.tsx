import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { LoadError, RefreshButton } from "@/components/LoadError";
import { MockBadge } from "@/components/MockBadge";
import { EmptyState } from "@/components/ui";
import { listLogs } from "@/lib/agent-logs";
import { formatDateTime } from "@/lib/dates";
import { toPublicError } from "@/lib/errors";
import { getCurrentUser } from "@/lib/user";
import { LOG_STATUSES, type AgentLog, type LogStatus } from "@/types";

export const metadata: Metadata = { title: "Agent Activity" };

const PAGE_SIZE = 20;

const STATUS_VIEW: Record<LogStatus, { label: string; style: string }> = {
  success: { label: "Success", style: "bg-emerald-50 text-emerald-700 ring-emerald-300" },
  partial: { label: "Partial", style: "bg-amber-50 text-amber-800 ring-amber-300" },
  failed: { label: "Failed", style: "bg-red-50 text-red-700 ring-red-300" },
  needs_clarification: { label: "Needs clarification", style: "bg-violet-50 text-violet-700 ring-violet-300" },
  pending_confirmation: { label: "Awaiting confirmation", style: "bg-amber-50 text-amber-800 ring-amber-300" },
  cancelled: { label: "Cancelled", style: "bg-slate-100 text-slate-700 ring-slate-300" },
};

function StatusPill({ status }: { status: string }) {
  const view = STATUS_VIEW[status as LogStatus] ?? { label: status, style: "bg-slate-100 text-slate-700 ring-slate-300" };
  return <span className={`badge ${view.style}`}>{view.label}</span>;
}

function Details({ log }: { log: AgentLog }) {
  let details: unknown = log.action_details;
  if (typeof details === "string") {
    try {
      details = JSON.parse(details);
    } catch {
      // Show the stored text as it is.
    }
  }
  if (!details) return <span className="text-slate-400">No details</span>;
  const record = typeof details === "object" ? (details as Record<string, unknown>) : {};
  const summary = [record.error, record.result].find((value) => typeof value === "string") as string | undefined;
  return (
    <div className="min-w-0">
      {summary && <p className="break-words">{summary}</p>}
      <details className="mt-1">
        <summary className="cursor-pointer text-xs font-medium text-indigo-600">Action details</summary>
        <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-xs whitespace-pre-wrap break-all text-slate-100">
          {JSON.stringify(details, null, 2)}
        </pre>
      </details>
    </div>
  );
}

const toolName = (log: AgentLog) =>
  log.tool_name ? <code className="font-mono text-xs">{log.tool_name}</code> : <span className="text-slate-400">No tool selected</span>;

function pageHref(status: string | undefined, page: number) {
  const query = new URLSearchParams({ ...(status && { status }), ...(page > 1 && { page: String(page) }) }).toString();
  return query ? `/activity?${query}` : "/activity";
}

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  await connection();
  const params = await searchParams;
  const status = LOG_STATUSES.find((s) => s === params.status);
  const requestedPage = Math.min(Math.max(Number.parseInt(String(params.page), 10) || 1, 1), 1_000_000);

  let result;
  try {
    const user = await getCurrentUser();
    result = await listLogs(user.id, { status, page: requestedPage, pageSize: PAGE_SIZE });
  } catch (error) {
    return <LoadError message={toPublicError(error).message} />;
  }
  const { logs, total, page, pages } = result;

  const filters = [{ value: undefined, label: "All" }, ...LOG_STATUSES.map((s) => ({ value: s, label: STATUS_VIEW[s].label }))];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter by execution status" className="flex flex-wrap gap-2">
          {filters.map((filter) => (
            <Link
              key={filter.label}
              href={pageHref(filter.value, 1)}
              aria-current={status === filter.value ? "true" : undefined}
              className={`btn btn-sm ${status === filter.value ? "btn-primary" : "btn-secondary"}`}
            >
              {filter.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <MockBadge />
          <RefreshButton />
        </div>
      </div>

      {logs.length === 0 ? (
        <EmptyState
          title={status ? "No activity with this status" : "No agent activity yet"}
          message={status ? undefined : "Operations performed by the AI Agent will appear here."}
        />
      ) : (
        <>
          <div className="card hidden overflow-x-auto p-0 sm:p-0 lg:block">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="w-[28%] px-4 py-3">Instruction</th>
                  <th className="w-[14%] px-4 py-3">Tool</th>
                  <th className="w-[30%] px-4 py-3">Action details</th>
                  <th className="w-[14%] px-4 py-3">Status</th>
                  <th className="w-[14%] px-4 py-3">Date and time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="align-top">
                    <td className="px-4 py-3 break-words">{log.user_instruction}</td>
                    <td className="px-4 py-3 break-words">{toolName(log)}</td>
                    <td className="px-4 py-3">
                      <Details log={log} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={log.execution_status} />
                    </td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(log.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="space-y-3 lg:hidden">
            {logs.map((log) => (
              <li key={log.id} className="card space-y-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusPill status={log.execution_status} />
                  <span className="text-xs text-slate-500">{formatDateTime(log.created_at)}</span>
                </div>
                <p className="font-medium break-words">{log.user_instruction}</p>
                <p>{toolName(log)}</p>
                <Details log={log} />
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-between gap-3 text-sm text-slate-500">
            <span>
              Page {page} of {pages} · {total} record{total === 1 ? "" : "s"}
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link className="btn btn-secondary btn-sm" href={pageHref(status, page - 1)}>
                  Previous
                </Link>
              )}
              {page < pages && (
                <Link className="btn btn-secondary btn-sm" href={pageHref(status, page + 1)}>
                  Next
                </Link>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
