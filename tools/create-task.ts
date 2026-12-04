import "server-only";
import { z } from "zod";
import { createdReply, duplicateReply } from "@/lib/mock-agent/responses";
import { createTaskUnlessDuplicate } from "@/lib/tasks";
import { idSchema, LIMITS, taskCreateSchema } from "@/lib/validation";
import { defineTool } from "@/tools/shared";

export const createTaskTool = defineTool({
  name: "create_task",
  kind: "write",
  // The agent never supplies a status, so new tasks start as pending.
  schema: taskCreateSchema.omit({ status: true }).extend({
    /** IDs of tasks that must be completed first. */
    depends_on: z.array(idSchema).max(LIMITS.dependencies).default([]),
    /** What counts as "already saved": made moments ago, or any identical open task. */
    match: z.enum(["recent", "identical"]).default("recent"),
  }),
  async execute({ depends_on, match, ...input }, { userId }) {
    const { task, duplicate, linked } = await createTaskUnlessDuplicate(
      userId,
      { ...input, status: "pending" },
      { prerequisites: depends_on, windowSeconds: match === "identical" ? null : 120 },
    );
    return {
      status: "success",
      changed: !duplicate || linked.length > 0,
      message: duplicate ? duplicateReply(task, match === "recent", linked) : createdReply(task),
      sections: [{ title: duplicate ? "Existing task" : "New task", total: 1, tasks: [task] }],
      data: [task],
      duplicate,
      details: { duplicate, linked_dependencies: linked.map((t) => t.id) },
    };
  },
});
