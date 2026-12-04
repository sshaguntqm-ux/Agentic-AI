import "server-only";
import { z } from "zod";
import { deadlineReply } from "@/lib/mock-agent/responses";
import { getDeadlines } from "@/lib/tasks";
import { DEADLINE_WINDOWS } from "@/types";
import { defineTool } from "@/tools/shared";

const SHOWN = 50;

export const checkDeadlinesTool = defineTool({
  name: "check_deadlines",
  kind: "read",
  schema: z.object({
    window: z.enum(DEADLINE_WINDOWS),
    include_completed: z.boolean().default(false),
  }),
  async execute({ window, include_completed }, { userId }) {
    const { main, overdue } = await getDeadlines(userId, window, include_completed);
    // "All" shows both lists; "next 7 days" mentions the overdue count but lists only what is coming.
    const sections = window === "all" ? [overdue, main] : [main];
    return {
      status: "success",
      message: deadlineReply(window, include_completed, { main: main.total, overdue: overdue.total }),
      sections: sections
        .filter((section) => section.total > 0)
        .map((section) => ({ ...section, tasks: section.tasks.slice(0, SHOWN) })),
      data: sections.flatMap((section) => section.tasks),
    };
  },
});
