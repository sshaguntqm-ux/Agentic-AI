import { fail, ok, parse, parseTaskId, readJson } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { deleteTask, getTask, updateTask } from "@/lib/tasks";
import { getCurrentUser } from "@/lib/user";
import { taskUpdateSchema } from "@/lib/validation";

type Context = RouteContext<"/api/tasks/[id]">;

// A task owned by someone else is reported exactly like a missing one.
const notFound = () => new AppError("Task not found.", 404);

export async function GET(_request: Request, { params }: Context) {
  try {
    const taskId = parseTaskId((await params).id);
    const user = await getCurrentUser();
    const task = await getTask(user.id, taskId);
    if (!task) throw notFound();
    return ok(task);
  } catch (error) {
    return fail(error);
  }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const taskId = parseTaskId((await params).id);
    const patch = parse(taskUpdateSchema, await readJson(request));
    const user = await getCurrentUser();
    const task = await updateTask(user.id, taskId, patch);
    if (!task) throw notFound();
    return ok(task);
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const taskId = parseTaskId((await params).id);
    const user = await getCurrentUser();
    if (!(await deleteTask(user.id, taskId))) throw notFound();
    return ok({ id: taskId });
  } catch (error) {
    return fail(error);
  }
}
