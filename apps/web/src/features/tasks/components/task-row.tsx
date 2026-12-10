import { hasPermission, permissionKey, type Task } from "@ghar/contracts";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { bookingPath } from "@/features/bookings/paths";
import { formatDateTime } from "@/lib/format-date";
import { TASK_STATUS_LABELS, TASK_TYPE_LABELS } from "../labels";
import { TASK_CUSTOMER_NO_ACCESS } from "../messages";
import { TaskActions } from "./task-actions";

const TYPE_TONES: Record<Task["type"], BadgeTone> = {
  FOLLOW_UP: "info",
  GENERAL: "neutral",
  PAYMENT_REMINDER: "warning",
};

const STATUS_TONES: Record<Task["status"], BadgeTone> = {
  OPEN: "neutral",
  DONE: "success",
  CANCELLED: "neutral",
};

/** The linked customer and enquiry. Names come only from the view; a customer the viewer may not see is shown as "no access". */
function LinkedRecord({ task }: { task: Task }) {
  const user = useAuthenticatedUser();
  const canCustomers = hasPermission(user, permissionKey("customers", "view"));
  const canEnquiries = hasPermission(user, permissionKey("enquiries", "view"));
  const parts: ReactNode[] = [];

  if (task.customer) {
    parts.push(
      canCustomers ? (
        <Link
          key="customer"
          to={`/sales/customers/${task.customer.id}`}
          className="text-accent hover:underline"
        >
          {task.customer.displayName}
        </Link>
      ) : (
        <span key="customer">{task.customer.displayName}</span>
      ),
    );
  } else if (task.customerId) {
    parts.push(<span key="customer">{TASK_CUSTOMER_NO_ACCESS}</span>);
  }

  if (task.enquiryId) {
    parts.push(
      canEnquiries ? (
        <Link
          key="enquiry"
          to={`/sales/enquiries/${task.enquiryId}`}
          className="text-accent hover:underline"
        >
          Enquiry
        </Link>
      ) : (
        <span key="enquiry">Enquiry (no access)</span>
      ),
    );
  }

  if (parts.length === 0) return <span>Not linked to a customer or enquiry</span>;
  return (
    <span className="flex flex-wrap gap-x-2">
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden="true">· </span> : null}
          {part}
        </span>
      ))}
    </span>
  );
}

/** The booking a payment reminder belongs to. Present only when the viewer may see that booking. */
function BookingLink({ task }: { task: Task }) {
  if (!task.booking) return null;
  return (
    <p>
      Booking:{" "}
      <Link to={bookingPath(task.booking.id)} className="text-accent hover:underline">
        {task.booking.number}
      </Link>
    </p>
  );
}

/** Who created the task. Server-created payment reminders have no creator. */
function CreatedBy({ task }: { task: Task }) {
  return <p>{task.createdBy ? `Created by ${task.createdBy.name}` : "Created by system"}</p>;
}

/** One task. Due and overdue come from the server (`dueAt`, `isOverdue`); buttons follow `allowedActions`. */
export function TaskRow({
  task,
  onCompleted,
}: {
  task: Task;
  onCompleted?: ((done: Task) => void) | undefined;
}) {
  return (
    <li className="rounded-md border border-border bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium text-foreground">{task.title}</h3>
        <Badge tone={TYPE_TONES[task.type]}>{TASK_TYPE_LABELS[task.type]}</Badge>
        {task.status !== "OPEN" ? (
          <Badge tone={STATUS_TONES[task.status]}>{TASK_STATUS_LABELS[task.status]}</Badge>
        ) : null}
        {task.isOverdue ? <Badge tone="danger">Overdue</Badge> : null}
        {task.isPrivate ? <Badge tone="warning">Private</Badge> : null}
      </div>
      <div className="mt-2 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
        <p>
          <LinkedRecord task={task} />
        </p>
        <p>
          Due:{" "}
          {task.dueAt ? (
            <time dateTime={task.dueAt}>{formatDateTime(task.dueAt)}</time>
          ) : (
            "No due date"
          )}
        </p>
        <BookingLink task={task} />
        <p>Assigned to {task.assignee.name}</p>
        <CreatedBy task={task} />
        {task.status === "DONE" && task.outcome ? <p>Outcome: {task.outcome}</p> : null}
        {task.status === "CANCELLED" && task.cancelReason ? (
          <p>Reason: {task.cancelReason}</p>
        ) : null}
      </div>
      <div className="mt-3">
        <TaskActions task={task} onCompleted={onCompleted} />
      </div>
    </li>
  );
}
