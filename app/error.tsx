"use client";

import { ErrorAlert } from "@/components/ui";

export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <ErrorAlert
      message="Something went wrong while showing this page."
      action={
        <button type="button" className="btn btn-secondary btn-sm" onClick={reset}>
          Try again
        </button>
      }
    />
  );
}
