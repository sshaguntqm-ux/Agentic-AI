"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ErrorAlert, Spinner } from "@/components/ui";

/** Reloads the current server-rendered page. */
export function RefreshButton({ label = "Refresh" }: { label?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {pending && <Spinner className="size-3" />}
      {label}
    </button>
  );
}

export function LoadError({ message }: { message: string }) {
  return <ErrorAlert message={message} action={<RefreshButton label="Try again" />} />;
}
