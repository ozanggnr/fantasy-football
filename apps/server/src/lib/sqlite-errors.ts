/**
 * Drizzle may wrap driver errors, so walk the `cause` chain looking for the SQLite error code or message.
 * Used to turn DB constraint failures (unique index, RAISE(ABORT, ...) triggers) into domain errors.
 */
function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current && chain.length < 10) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

export function isUniqueViolation(error: unknown): boolean {
  return errorChain(error).some((e) => {
    const err = e as { code?: unknown; message?: unknown };
    return err.code === 'SQLITE_CONSTRAINT_UNIQUE' || (typeof err.message === 'string' && err.message.includes('UNIQUE constraint failed'));
  });
}

/** True when a trigger raised RAISE(ABORT, message). */
export function isTriggerAbort(error: unknown, message: string): boolean {
  return errorChain(error).some((e) => {
    const err = e as { message?: unknown };
    return typeof err.message === 'string' && err.message.includes(message);
  });
}
