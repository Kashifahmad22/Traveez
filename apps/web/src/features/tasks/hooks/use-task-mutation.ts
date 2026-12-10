import { useMutation, useQueryClient } from "@tanstack/react-query";
import { taskKeys } from "../query-keys";
import { isTaskConflict } from "../messages";

/**
 * Wraps one task write. On success every task query and both activity timelines (customer and enquiry)
 * are refreshed, because a task write adds a timeline event when the task is linked. On a 409 the task
 * lists are re-read so the next attempt starts from the current version. Nothing is retried automatically.
 */
export function useTaskMutation<TVariables, TResult>(
  mutationFn: (variables: TVariables) => Promise<TResult>,
  onDone?: (result: TResult) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["customers", "timeline"] });
      void queryClient.invalidateQueries({ queryKey: ["enquiries", "timeline"] });
      onDone?.(result);
    },
    onError: (error) => {
      if (isTaskConflict(error)) void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}
