// The complete set of actions the agent can take. There is no delete tool.
import "server-only";
import type { ToolName } from "@/types";
import { checkDeadlinesTool } from "@/tools/check-deadlines";
import { createTaskTool } from "@/tools/create-task";
import { getTasksTool } from "@/tools/get-tasks";
import type { Tool } from "@/tools/shared";
import { updateTaskTool } from "@/tools/update-task";

export const TOOLS: Record<ToolName, Tool> = {
  create_task: createTaskTool,
  get_tasks: getTasksTool,
  update_task: updateTaskTool,
  check_deadlines: checkDeadlinesTool,
};
