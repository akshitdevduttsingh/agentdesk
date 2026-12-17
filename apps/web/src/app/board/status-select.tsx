"use client";

import { useTransition } from "react";
import type { TaskStatus } from "@agentdesk/db";
import { updateTaskStatus } from "./actions";
import { COLUMNS } from "./columns";

export function StatusSelect({
  taskId,
  status,
  className = "mt-2 w-full rounded border p-1 text-sm disabled:opacity-50",
}: {
  taskId: string;
  status: TaskStatus;
  className?: string;
}) {
  // isPending is true while the server is saving → we disable the dropdown.
  const [isPending, startTransition] = useTransition();

  return (
    <select
      value={status}
      disabled={isPending}
      onChange={(e) => {
        const next = e.target.value;
        startTransition(async () => {
          await updateTaskStatus(taskId, next);
        });
      }}
      className={className}
    >
      {COLUMNS.map((column) => (
        <option key={column.status} value={column.status}>
          {column.title}
        </option>
      ))}
    </select>
  );
}