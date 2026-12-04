import { fail, ok, parse, readJson } from "@/lib/api";
import { createTask, listTasks } from "@/lib/tasks";
import { getCurrentUser } from "@/lib/user";
import { taskCreateSchema, taskFiltersSchema } from "@/lib/validation";

export async function GET(request: Request) {
  try {
    // Empty query parameters mean "no filter".
    const params = [...new URL(request.url).searchParams].filter(([, value]) => value !== "");
    const filters = parse(taskFiltersSchema, Object.fromEntries(params), "Invalid filter.");
    const user = await getCurrentUser();
    return ok(await listTasks(user.id, filters));
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = parse(taskCreateSchema, await readJson(request));
    const user = await getCurrentUser();
    return ok(await createTask(user.id, input), 201);
  } catch (error) {
    return fail(error);
  }
}
