import { videoKey, type SummaryTask } from "./types/task";

export interface TaskEvent {
  type: "TASK_UPDATED";
  taskId: string;
  videoKey: string;
  revision: number;
}
export const taskEvent = (task: SummaryTask): TaskEvent => ({
  type: "TASK_UPDATED",
  taskId: task.id,
  videoKey: videoKey(task.video),
  revision: task.revision || 0,
});
export function acceptTaskEvent(
  value: unknown,
  revisions: Map<string, number>,
): value is TaskEvent {
  const event = value as TaskEvent | null;
  if (
    !event ||
    event.type !== "TASK_UPDATED" ||
    typeof event.taskId !== "string" ||
    typeof event.videoKey !== "string" ||
    !Number.isSafeInteger(event.revision) ||
    event.revision < 0 ||
    event.revision <= (revisions.get(event.taskId) ?? -1)
  )
    return false;
  revisions.set(event.taskId, event.revision);
  return true;
}
