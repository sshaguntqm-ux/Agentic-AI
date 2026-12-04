import type { Metadata } from "next";
import { TaskManager } from "@/components/TaskManager";

export const metadata: Metadata = { title: "My Tasks" };

export default function TasksPage() {
  return <TaskManager />;
}
