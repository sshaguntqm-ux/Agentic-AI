# Smart Task Manager – Agentic AI (Mock Agent Mode)

A learning project: manage tasks by hand, or type an instruction and watch an agent pick a tool, run it on MySQL and report the result.

> **The agent is a rule-based Mock Agent.** There is no language model, no API key and no external AI service. It understands set phrasings only.

Stack: Next.js (App Router), React, TypeScript, Tailwind CSS, Route Handlers, Zod, MySQL 8 via mysql2.

## Setup

Requirements: Node.js 22 or newer and MySQL 8.

```bash
npm install
```

### Database

The app uses the `smart_task_manager` database (`users`, `tasks`, `task_dependencies`, `agent_logs`) and the demo user in `users`.

- **Existing database without dependencies:** run [db/migrations/001-task-dependencies.sql](db/migrations/001-task-dependencies.sql) once. It adds the `task_dependencies` table and the `tasks.duration_days` and `tasks.assignee` columns.
- **New machine:** run [db/schema.sql](db/schema.sql). It creates what is missing and changes nothing else.

### Environment variables (`.env.local`)

| Variable | Required | Meaning |
|---|---|---|
| `DB_HOST` | no | Default `127.0.0.1` |
| `DB_PORT` | no | Default `3306` |
| `DB_USER` | yes | MySQL user |
| `DB_PASSWORD` | yes, if the user has one | Put it in double quotes if it contains `#`; write `$` as `\$` |
| `DB_NAME` | no | Default `smart_task_manager` |
| `DEMO_USER_ID` | no | The fixed development user. Default: the lowest `users.id` |

The app only needs `SELECT, INSERT, UPDATE, DELETE` on this database, so a dedicated MySQL user is safer than an administrator account.

### Run

```bash
npm run dev                      # development, http://127.0.0.1:3000
npm run build && npm start       # production
npm run typecheck
```

Both servers listen on `127.0.0.1` only, because there is no login.

## How the agent works

```
instruction → split into clauses → understand each clause → build an execution plan
            → run the steps with the four tools → MySQL → summary + agent_logs
```

| Stage | Where |
|---|---|
| Clean up the text, protect quoted passages | `lib/mock-agent/normalize.ts` |
| Find task lists and dependency sentences | `creation.ts`, `attributes.ts`, `dependencies.ts` |
| Match "frontend and backend development" to task titles, order by dependency | `match.ts`, `graph.ts` |
| Split into separate actions | `lib/mock-agent/segment.ts` |
| Vocabulary: status, priority, ranking, deadlines, references | `lib/mock-agent/lexicon.ts` |
| Read each clause | `intent.ts`, `parse-create.ts`, `parse-query.ts`, `parse-update.ts`, `dates.ts` |
| Order the steps and resolve "it", "them", "the highest-priority one" | `lib/mock-agent/planner.ts` |
| Run the plan, passing real results between steps | `lib/executor.ts` |
| Start, resume and log a run | `lib/agent.ts` |
| Validate, execute, log each tool call | `tools/` |
| Word the reply | `lib/mock-agent/responses.ts` |

Example: *"Show me all my pending tasks. Find the highest-priority task and mark it as completed. Then show me the updated task list."*

```json
[
  { "order": 1, "tool": "get_tasks", "parameters": { "status": "pending" } },
  { "order": 2, "action": "identify_highest_priority_task", "from_step": 1, "require_one": true },
  { "order": 3, "tool": "update_task", "parameters": { "status": "completed" },
    "target": { "from_step": 2, "mode": "one" }, "only_if_status": "pending" },
  { "order": 4, "tool": "get_tasks", "parameters": { "status": "all" } }
]
```

The task ID for step 3 comes from the rows returned by step 1.

To use a real language model later, replace the stages up to and including the planner. The executor, tools and database layer can stay.

### Execution rules

- **All or nothing planning:** if any part of an instruction is not understood, nothing runs and the agent asks.
- **Ties:** when several tasks match "the one", the plan pauses. After you choose, the remaining steps run.
- **Failures:** a failed step stops only the steps that depend on it. The summary says what succeeded, failed or did not run.
- **Confirmation:** a change that would discard data ends the plan there; later steps are reported as not run.
- **Completing a ranked task** considers pending tasks, unless you name another group.
- Priority ranking: High 3, Medium 2, Low 1.

## Task lists and dependencies

```
Add the following tasks:
- Design homepage – 3 days
- Develop backend – 5 days
- Develop frontend – 4 days
- Testing – 2 days
- Deployment – 1 day

Ensure that testing starts only after frontend and backend development are completed. Deployment must happen after testing.
```

Plan: validate the whole list → look up any existing tasks it refers to → create in dependency order → read the rows back → verify and report.

- **List forms:** bullets, numbers, one task per line after a colon, or `Add tasks: A (1 day), B (2 days) and C`.
- **Per task:** duration (days or weeks), priority, assignee (`assigned to Sam`, `@Sam`), due date, `depends on …`.
- **Dependency sentences:** *X starts only after Y* · *X depends on Y* · *X cannot start until Y is done* · *Y must be completed before X* · *After Y, X* · *Each task depends on the previous one*.
- **Checked before anything is created:** repeated titles, self and circular dependencies, ambiguous or unknown names.
- **Retries:** in a list, a task identical to an unfinished one (title, details, priority, duration, assignee, due date) is reused, not created again.
- **Partial failure:** a task that fails is reported, tasks that depend on it are not created, the rest are.
- **Enforced everywhere** (agent, API and My Tasks): a task cannot start or be completed until all its prerequisites are completed, and a prerequisite cannot be reopened once a dependent task has started.
- **Durations** are stored but do not set due dates.
- **Projects** do not exist in this app; a request to create one is reported as not done.

## Supported instructions

| You want | Examples |
|---|---|
| Create | Create a task to learn React · Add a high-priority task to ship it tomorrow · Create a task Release that takes 2 days and depends on Testing |
| Dependencies | Deployment depends on testing · Make QA wait for the build |
| Assign, duration | Assign testing to Asha · Unassign testing · Show tasks assigned to Asha · Change the duration of testing to 1 week |
| List, filter, search, count | Show my pending tasks · What do I still need to complete? · Find all medium-priority tasks · Find tasks related to AI · How many are still pending? |
| Rank | Which tasks have the highest priority? · What should I work on next? |
| Update one | Mark my React task as completed · Complete my most important pending task · Rename React to Learn hooks · Mark task #3 as done |
| Update a group | Change the priority of all medium-priority tasks to high · Show unfinished tasks and complete them all |
| Deadlines | Check my deadlines · What's due today? · Show overdue tasks · Reschedule my overdue tasks to tomorrow |
| Several steps | Show pending tasks, complete the highest-priority one, and show the updated list |

- **Dates:** today, tomorrow, day after tomorrow, next week (7 days ahead), next Monday, Friday, in 3 days, 2027-01-15, 5 January. Optional time: `at 5pm`, `at 17:00`. A date without a time is stored as 23:59.
- **Quotes** keep a title exactly as written: `Create a task "Buy bread and call Sam" due tomorrow`.
- **Limits:** 4000 characters, up to 8 actions per instruction, 30 tasks per list and 50 tasks per group change.
- **Not supported:** conditions such as "except", "or" or "from last month", and references to earlier messages.

## Safety rules

- Tools use fixed, parameterized queries. The agent never runs SQL.
- The user is resolved on the server. A `user_id` from the browser is ignored.
- Naming a task needs exactly one whole-word match; otherwise you choose.
- Changes to "all tasks" with no filter are refused. Titles and descriptions change one task at a time.
- Erasing a description or due date, or overwriting a description, waits for **Confirm**.
- The agent cannot delete. My Tasks deletes, after confirmation.
- An identical open task sent to the agent again within 2 minutes is not inserted twice.

## Activity log

Each run writes one `execution_plan` row (instruction, plan, ordered execution with parameters and results, final reply, overall status) and one row per tool call, linked by `run_id`. An instruction that runs nothing writes a single row. Statuses: `success`, `partial`, `failed`, `needs_clarification`, `pending_confirmation`, `cancelled`.

## API

| Method and path | Purpose |
|---|---|
| `GET /api/tasks` | List. Query: `search`, `status`, `priority`, `due` (`overdue`, `today`, `week`, `none`), `due_date` |
| `POST /api/tasks` | Create (also accepts `duration_days`, `assignee`) |
| `GET /api/tasks/[id]` | One task |
| `PUT /api/tasks/[id]` | Update the supplied fields |
| `DELETE /api/tasks/[id]` | Delete |
| `POST /api/agent` | `{ message }`, or `{ run_id, task_id }` to answer a "which task?" question and continue the plan |
| `POST /api/agent/confirm` | `{ id, decision: "approve" \| "reject" }` |

Responses are `{ success: true, data }` or `{ success: false, error: { message, fields? } }`. Request bodies must be `application/json`.

## Apache

This folder is under `/var/www/html`. The `.htaccess` file denies all web access so Apache cannot serve the source or `.env.local`. Keep it, and keep `.env.local` readable only by you (`chmod 600 .env.local`).

## Limitations

- Dependencies are added through the agent only, and cannot yet be removed except by deleting one of the two tasks. Deleting a prerequisite unblocks the tasks that waited for it.
- The task form does not edit duration or assignee.

- The agent is rule-based; unlisted phrasings may be refused or read differently than you meant. Check the "Details the agent extracted" panel.
- No authentication; one fixed demo user.
- The chat is lost on page reload (tasks and activity are stored in MySQL).
- Due times are server-local wall-clock times.
- The task list is not paginated.
