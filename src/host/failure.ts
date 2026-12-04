/**
 * A worker's failure, sent to the page that started it as `{ type: 'error', message }` (with the stack where there is
 * one): the one way the simulation's, the land's and the ground pictures' workers report one (each answer type has
 * this shape).
 */
export function postFailure(e: unknown): void {
  const failed = { type: 'error' as const, message: e instanceof Error ? e.stack ?? e.message : String(e) };
  self.postMessage(failed);
}
