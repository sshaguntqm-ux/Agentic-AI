import type { Metadata } from "next";
import { AgentChat } from "@/components/AgentChat";

export const metadata: Metadata = { title: "AI Agent" };

export default function AgentPage() {
  return <AgentChat />;
}
