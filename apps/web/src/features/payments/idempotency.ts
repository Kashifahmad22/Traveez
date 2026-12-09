/**
 * Idempotency keys for one submission. The key is created once per dialog and reused for every retry of the
 * same body, so a network error followed by "try again" cannot record the entry twice. When the body changes
 * (the user corrected a field), a new key is used: the server refuses a key reused with a different body
 * (422 idempotency_key_reused).
 */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export interface SubmissionKeys {
  /** The key to send with `body` (the request body, without its idempotencyKey). */
  keyFor(body: unknown): string;
}

export function createSubmissionKeys(makeKey: () => string = newIdempotencyKey): SubmissionKeys {
  let key = makeKey();
  let lastBody: string | undefined;
  return {
    keyFor(body: unknown): string {
      const json = JSON.stringify(body);
      if (lastBody !== undefined && json !== lastBody) key = makeKey();
      lastBody = json;
      return key;
    },
  };
}
