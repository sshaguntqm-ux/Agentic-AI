"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import { AgentIcon, SendIcon } from "@/components/icons";
import { MockBadge } from "@/components/MockBadge";
import { TaskCard } from "@/components/TaskCard";
import { useToast } from "@/components/Toast";
import { Spinner } from "@/components/ui";
import { apiRequest } from "@/lib/api-client";
import { formatDue } from "@/lib/dates";
import { LIMITS } from "@/lib/validation";
import { AGENT_ACTIONS, type AgentReply, type ToolStep } from "@/types";

const EXAMPLES: { tool: string; prompts: string[] }[] = [
  {
    tool: "create_task",
    prompts: [
      "Create a task to learn React",
      "Create a high-priority task to complete documentation",
      "Add a task to finish my assignment tomorrow",
      "Create a low-priority task to read a book next week",
    ],
  },
  {
    tool: "get_tasks",
    prompts: ["Show all my tasks", "Show my pending tasks", "List my completed tasks", "Show tasks that are in progress"],
  },
  {
    tool: "update_task",
    prompts: ["Mark my React task as completed", "Change the priority of documentation to high", "Mark my assignment as in progress"],
  },
  {
    tool: "check_deadlines",
    prompts: ["Show my tasks due today", "Which tasks are due tomorrow?", "Show my upcoming deadlines", "Do I have any overdue tasks?"],
  },
];

type Entry =
  | { id: number; role: "user"; text: string }
  | { id: number; role: "assistant"; reply: string; error?: string; steps: ToolStep[] };

// Kept outside the component so the conversation, including a reply still on its
// way, survives moving between pages.
const NO_ENTRIES: Entry[] = [];
let savedEntries = NO_ENTRIES;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(change: (current: Entry[]) => Entry[]) {
  savedEntries = change(savedEntries);
  listeners.forEach((listener) => listener());
}

function stepLabel(step: ToolStep): { text: string; style: string } {
  const neutral = "border-slate-300 bg-slate-100 text-slate-700";
  if (step.status === "success" && step.changed === false) return { text: "No change needed", style: neutral };
  if (step.status === "success" && AGENT_ACTIONS.some((action) => action === step.tool)) {
    return { text: "Checked by the agent", style: "border-blue-300 bg-blue-50 text-blue-800" };
  }
  const labels: Record<ToolStep["status"], { text: string; style: string }> = {
    skipped: { text: "Not run", style: neutral },
    partial: { text: "Partly completed", style: "border-amber-300 bg-amber-50 text-amber-900" },
    success:
      step.kind === "write"
        ? { text: "Completed · database updated", style: "border-emerald-300 bg-emerald-50 text-emerald-800" }
        : { text: "Retrieved from database", style: "border-blue-300 bg-blue-50 text-blue-800" },
    failed: { text: "Failed · nothing changed", style: "border-red-300 bg-red-50 text-red-800" },
    needs_clarification: { text: "Needs your choice · nothing changed", style: "border-amber-300 bg-amber-50 text-amber-900" },
    pending_confirmation: { text: "Needs confirmation · not applied yet", style: "border-amber-300 bg-amber-50 text-amber-900" },
    cancelled: { text: "Cancelled · nothing changed", style: neutral },
  };
  return labels[step.status];
}

const showValue = (field: string, value: string | null) =>
  value === null ? "(empty)" : field === "due_date" ? formatDue(value) : value;

function StepCard({
  step,
  busy,
  onResolve,
  onChoose,
}: {
  step: ToolStep;
  busy: boolean;
  onResolve: (id: number, decision: "approve" | "reject") => void;
  onChoose: (step: ToolStep, taskId: number) => void;
}) {
  const label = stepLabel(step);
  const { confirmation, choose } = step;
  const input = Object.entries(step.input);
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs font-semibold ${label.style}`}>
        <span>{label.text}</span>
        <span className="font-normal">
          {AGENT_ACTIONS.some((action) => action === step.tool) ? "Agent step: " : "Selected tool: "}
          <code className="font-mono font-semibold break-all">{step.tool}</code>
        </span>
      </div>
      <div className="space-y-3 p-3">
        {input.length > 0 && (
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer font-medium text-indigo-600">Details the agent extracted</summary>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              {input.map(([name, value]) => (
                <div key={name} className="contents">
                  <dt className="font-mono text-slate-500">{name}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}

        {confirmation && step.status === "pending_confirmation" && (
          <div className="rounded-lg border border-amber-300 bg-white p-3 text-sm">
            <p className="font-medium">Proposed changes to “{confirmation.task_title}”</p>
            <ul className="mt-2 space-y-1">
              {confirmation.changes.map((change) => (
                <li key={change.field} className="break-words">
                  <span className="font-medium">{change.field.replace("_", " ")}:</span>{" "}
                  <span className="text-slate-500 line-through">{showValue(change.field, change.from)}</span> →{" "}
                  {showValue(change.field, change.to)}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => onResolve(confirmation.id, "approve")}>
                {busy && <Spinner className="size-3" />}
                Confirm
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onResolve(confirmation.id, "reject")}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {(step.status === "skipped" || step.status === "failed") && (
          <p className="text-sm break-words text-slate-700">{step.message}</p>
        )}

        {step.status !== "pending_confirmation" &&
          step.sections.map((section) => (
            <div key={section.title} className="space-y-2">
              <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                {section.title} ({section.total})
              </p>
              {section.tasks.map((task) => (
                <div key={task.id} className="space-y-1">
                  <TaskCard task={task} />
                  {task.description && !choose && (
                    <p className="px-3 text-xs break-words whitespace-pre-line text-slate-500">{task.description}</p>
                  )}
                  {choose && (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onChoose(step, task.id)}>
                      Choose task #{task.id}
                    </button>
                  )}
                </div>
              ))}
              {section.total > section.tasks.length && (
                <p className="text-xs text-slate-500">
                  Showing {section.tasks.length} of {section.total}. See My Tasks for the full list.
                </p>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}

function Examples({ disabled, onPick }: { disabled: boolean; onPick: (prompt: string) => void }) {
  return (
    <div className="grid gap-4 text-left sm:grid-cols-2">
      {EXAMPLES.map((group) => (
        <div key={group.tool} className="space-y-2">
          <p className="font-mono text-xs font-semibold text-slate-500">{group.tool}</p>
          {group.prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="btn btn-secondary btn-sm w-full justify-start text-left font-normal"
              disabled={disabled}
              onClick={() => onPick(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function AgentChat() {
  const notify = useToast();
  const entries = useSyncExternalStore(subscribe, () => savedEntries, () => NO_ENTRIES);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [resolving, setResolving] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Every instruction is answered, so a trailing user entry means one is in progress.
  const waiting = entries.at(-1)?.role === "user";

  useEffect(() => {
    if (entries.length) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [entries]);

  async function ask(shown: string, body: { message: string } | { run_id: number; task_id: number }) {
    if (savedEntries.at(-1)?.role === "user") return;
    const id = Date.now();
    update((all) => [...all, { id, role: "user", text: shown }]);
    setInput("");
    setInputError("");
    try {
      const data = await apiRequest<AgentReply>("/api/agent", { method: "POST", body });
      update((all) => [...all, { id: id + 1, role: "assistant", reply: data.reply, steps: data.steps }]);
    } catch (cause) {
      const error = (cause as Error).message;
      update((all) => [...all, { id: id + 1, role: "assistant", reply: "", error, steps: [] }]);
    }
  }

  /** Answers a "which task?" question, which lets the paused plan continue. */
  function chooseTask(step: ToolStep, taskId: number) {
    if (!step.choose || savedEntries.at(-1)?.role === "user") return;
    const task = step.sections.flatMap((s) => s.tasks).find((t) => t.id === taskId);
    const { run_id } = step.choose;
    // Each question can be answered once.
    update((all) =>
      all.map((entry) =>
        entry.role === "assistant"
          ? { ...entry, steps: entry.steps.map((s) => (s === step ? { ...s, choose: undefined } : s)) }
          : entry,
      ),
    );
    void ask(`Task #${taskId}: ${task?.title ?? ""}`, { run_id, task_id: taskId });
  }

  function send(text: string) {
    const message = text.trim();
    if (!message) return setInputError("Enter an instruction for the agent.");
    if (message.length > LIMITS.message) return setInputError(`Keep the instruction under ${LIMITS.message} characters.`);

    // A bare number answers the latest "which task?" question.
    const last = savedEntries.at(-1);
    const number = /^(?:task )?#? ?(\d+)$/i.exec(message)?.[1];
    if (number && last?.role === "assistant") {
      const step = last.steps.find((s) => s.choose);
      if (step?.sections.some((s) => s.tasks.some((t) => t.id === Number(number)))) {
        return chooseTask(step, Number(number));
      }
    }
    void ask(message, { message });
  }

  async function resolve(confirmationId: number, decision: "approve" | "reject") {
    setResolving(true);
    try {
      const result = await apiRequest<ToolStep>("/api/agent/confirm", {
        method: "POST",
        body: { id: confirmationId, decision },
      });
      update((all) =>
        all.map((entry) => {
          if (entry.role !== "assistant") return entry;
          const proposed = entry.steps.find((s) => s.confirmation?.id === confirmationId);
          if (!proposed) return entry;
          return {
            ...entry,
            reply: entry.reply.replace(proposed.message, result.message),
            steps: entry.steps.map((s) => (s === proposed ? { ...result, input: s.input } : s)),
          };
        }),
      );
      notify(result.status === "failed" ? "error" : "success", result.message);
    } catch (cause) {
      notify("error", (cause as Error).message);
    } finally {
      setResolving(false);
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(input);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(input);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-9rem)] max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-amber-900">
          <MockBadge />
          <span>Rule-based agent. No AI model or external API is used.</span>
        </div>
        {entries.length > 0 && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={waiting} onClick={() => update(() => [])}>
            Clear conversation
          </button>
        )}
      </div>

      <div className="flex-1 space-y-4" role="log" aria-live="polite">
        {entries.length === 0 && (
          <div className="card text-center">
            <AgentIcon className="mx-auto size-10 text-indigo-600" />
            <h2 className="card-title mt-2">Mock Task Agent</h2>
            <p className="mt-1 mb-4 text-sm text-slate-500">
              I match your instruction to a rule, pick one of four tools and run it on your database. I only understand set
              phrasings. Try an example:
            </p>
            <Examples disabled={waiting} onPick={send} />
          </div>
        )}

        {entries.map((entry) =>
          entry.role === "user" ? (
            <div key={entry.id} className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-sm break-words whitespace-pre-wrap text-white">
                {entry.text}
              </p>
            </div>
          ) : (
            <div key={entry.id} className="card space-y-3">
              <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <AgentIcon className="size-4 text-indigo-600" />
                Mock Agent
              </p>
              {entry.reply && <p className="text-sm break-words whitespace-pre-wrap text-slate-800">{entry.reply}</p>}
              {entry.error && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {entry.error}
                </p>
              )}
              {entry.steps.map((step) => (
                <StepCard key={step.key} step={step} busy={waiting || resolving} onResolve={resolve} onChoose={chooseTask} />
              ))}
              {!entry.error && entry.steps.length === 0 && (
                <p className="text-xs text-slate-400">No tool was run · nothing changed in the database.</p>
              )}
            </div>
          ),
        )}

        {waiting && (
          <div role="status" className="card flex items-center gap-3 text-sm text-slate-500">
            <Spinner />
            Working on your instruction…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {entries.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer text-sm font-medium text-indigo-600">Example prompts</summary>
          <div className="mt-3">
            <Examples disabled={waiting} onPick={send} />
          </div>
        </details>
      )}

      <form onSubmit={handleSubmit} noValidate className="sticky bottom-0 bg-slate-50 pt-1 pb-4">
        <div className="flex items-end gap-2">
          <textarea
            className={`input resize-none ${inputError ? "input-invalid" : ""}`}
            rows={2}
            aria-label="Instruction for the agent"
            aria-invalid={Boolean(inputError)}
            placeholder="e.g. Create a task to submit my report next Monday"
            maxLength={LIMITS.message}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setInputError("");
            }}
            onKeyDown={handleKeyDown}
          />
          <button type="submit" className="btn btn-primary h-10" disabled={waiting}>
            <SendIcon className="size-4" />
            <span className="sr-only sm:not-sr-only">Send</span>
          </button>
        </div>
        {inputError && <p className="field-error">{inputError}</p>}
      </form>
    </div>
  );
}
