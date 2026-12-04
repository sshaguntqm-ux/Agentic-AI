import "server-only";
import { z } from "zod";
import { listReply } from "@/lib/mock-agent/responses";
import { findTasksByReference, listTasks } from "@/lib/tasks";
import { idSchema, LIMITS, taskFiltersSchema } from "@/lib/validation";
import { STATUSES } from "@/types";
import { defineTool } from "@/tools/shared";

/** How many tasks the chat lists. Later plan steps always receive all of them. */
const SHOWN = 50;

export const getTasksTool = defineTool({
  name: "get_tasks",
  kind: "read",
  schema: taskFiltersSchema.pick({ priority: true, search: true }).extend({
    status: z.enum([...STATUSES, "open"]).optional(),
    assignee: z.string().trim().max(LIMITS.assignee).optional(),
    count_only: z.boolean().default(false),
    /** Read exactly these tasks. */
    ids: z.array(idSchema).max(500).optional(),
  }),
  async execute({ status, priority, search, assignee, count_only, ids }, { userId }) {
    if (ids) {
      const found = await listTasks(userId, { ids });
      const message = `Read back ${found.length} task${found.length === 1 ? "" : "s"} from the database.`;
      return { status: "success", message, data: found };
    }
    // For the agent, search words must match whole words: "AI" does not find "claim".
    const filters = { status, priority, assignee };
    const tasks = search
      ? await findTasksByReference(userId, search, filters)
      : await listTasks(userId, filters);
    const shown = count_only ? [] : tasks.slice(0, SHOWN);
    return {
      status: "success",
      message: listReply(tasks.length, count_only ? tasks.length : shown.length, { ...filters, search }),
      sections: shown.length ? [{ title: "Tasks", total: tasks.length, tasks: shown }] : [],
      data: tasks,
    };
  },
});
