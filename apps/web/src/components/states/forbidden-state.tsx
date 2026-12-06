export const FORBIDDEN_MESSAGE = "You do not have permission for this action.";

export function ForbiddenState() {
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center">
      <h2 className="text-lg font-semibold">{FORBIDDEN_MESSAGE}</h2>
    </div>
  );
}
