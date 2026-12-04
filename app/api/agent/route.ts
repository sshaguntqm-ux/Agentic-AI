import { resumeMockAgent, runMockAgent } from "@/lib/agent";
import { fail, ok, parse, readJson } from "@/lib/api";
import { getCurrentUser } from "@/lib/user";
import { agentChoiceSchema, agentRequestSchema } from "@/lib/validation";

/**
 * Runs the rule-based Mock Agent. The body is either a new instruction
 * `{ message }`, or `{ run_id, task_id }` answering a paused plan's question.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const isChoice = typeof body === "object" && body !== null && "run_id" in body;
    if (isChoice) {
      const { run_id, task_id } = parse(agentChoiceSchema, body, "Invalid request.");
      const user = await getCurrentUser();
      return ok(await resumeMockAgent(user.id, run_id, task_id));
    }
    const { message } = parse(agentRequestSchema, body, "Invalid request.");
    const user = await getCurrentUser();
    return ok(await runMockAgent(user.id, message));
  } catch (error) {
    return fail(error);
  }
}
