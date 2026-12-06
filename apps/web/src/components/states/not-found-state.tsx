/** Same copy for "missing" and "outside your scope": the UI must not tell them apart (EMPLOYEE_ACCESS §8). */
export const NOT_FOUND_MESSAGE = "Not found or no access.";

export function NotFoundState() {
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center">
      <h2 className="text-lg font-semibold">{NOT_FOUND_MESSAGE}</h2>
    </div>
  );
}
