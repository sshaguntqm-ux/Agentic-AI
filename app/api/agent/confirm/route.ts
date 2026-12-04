import { fail, ok, parse, readJson } from "@/lib/api";
import { getCurrentUser } from "@/lib/user";
import { confirmationSchema } from "@/lib/validation";
import { resolveUpdateConfirmation } from "@/tools/update-task";

/** Applies or cancels a change the agent proposed but was not allowed to make alone. */
export async function POST(request: Request) {
  try {
    const { id, decision } = parse(confirmationSchema, await readJson(request), "Invalid confirmation.");
    const user = await getCurrentUser();
    return ok(await resolveUpdateConfirmation(user.id, id, decision));
  } catch (error) {
    return fail(error);
  }
}
