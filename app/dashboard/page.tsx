import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { LoadError, RefreshButton } from "@/components/LoadError";
import { TaskCard } from "@/components/TaskCard";
import { EmptyState } from "@/components/ui";
import { toPublicError } from "@/lib/errors";
import { getDashboardData } from "@/lib/tasks";
import { getCurrentUser } from "@/lib/user";
import { PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, type Task } from "@/types";

export const metadata: Metadata = { title: "Dashboard" };

const BAR_COLORS = {
  low: "bg-slate-400",
  medium: "bg-amber-500",
  high: "bg-red-500",
  pending: "bg-slate-400",
  in_progress: "bg-blue-500",
  completed: "bg-emerald-500",
};

function Distribution({ title, rows, total }: { title: string; rows: { key: keyof typeof BAR_COLORS; label: string; value: number }[]; total: number }) {
  return (
    <section className="card">
      <h2 className="card-title">{title}</h2>
      <ul className="mt-4 space-y-3">
        {rows.map((row) => {
          const percent = total ? Math.round((row.value / total) * 100) : 0;
          return (
            <li key={row.key}>
              <div className="flex justify-between text-sm">
                <span>{row.label}</span>
                <span className="text-slate-500">
                  {row.value} ({percent}%)
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                <div className={`h-full rounded-full ${BAR_COLORS[row.key]}`} style={{ width: `${percent}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TaskSection({ title, tasks, empty }: { title: string; tasks: Task[]; empty: string }) {
  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="card-title">{title}</h2>
        <Link href="/tasks" className="text-sm font-medium text-indigo-600 hover:underline">
          View all
        </Link>
      </div>
      {tasks.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <div className="space-y-2">
          {tasks.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </div>
      )}
    </section>
  );
}

export default async function DashboardPage() {
  // Always read live data; never prerender at build time.
  await connection();

  let name: string;
  let data;
  try {
    const user = await getCurrentUser();
    name = user.name;
    data = await getDashboardData(user.id);
  } catch (error) {
    return <LoadError message={toPublicError(error).message} />;
  }
  const { stats, priorities, recent, upcoming } = data;

  const cards = [
    { label: "Total Tasks", value: stats.total, color: "text-slate-900" },
    { label: "Pending", value: stats.pending, color: "text-slate-600" },
    { label: "In Progress", value: stats.in_progress, color: "text-blue-600" },
    { label: "Completed", value: stats.completed, color: "text-emerald-600" },
    { label: "Overdue", value: stats.overdue, color: "text-red-600" },
  ];

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-slate-600">
          Welcome back, <span className="font-semibold text-slate-900">{name}</span>.
        </p>
        <RefreshButton />
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
        {cards.map((card) => (
          <div key={card.label} className="card last:col-span-2 sm:last:col-span-1">
            <dt className="text-sm text-slate-500">{card.label}</dt>
            <dd className={`mt-1 text-3xl font-semibold ${card.color}`}>{card.value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-4 sm:gap-6 xl:grid-cols-2">
        <TaskSection title="Recent tasks" tasks={recent} empty="No tasks yet" />
        <TaskSection title="Upcoming deadlines" tasks={upcoming} empty="No upcoming deadlines" />
        <Distribution
          title="Priority distribution"
          total={stats.total}
          rows={PRIORITIES.map((p) => ({ key: p, label: PRIORITY_LABELS[p], value: priorities[p] }))}
        />
        <Distribution
          title="Status distribution"
          total={stats.total}
          rows={STATUSES.map((s) => ({ key: s, label: STATUS_LABELS[s], value: stats[s] }))}
        />
      </div>
    </div>
  );
}
