/** Expected, user-facing failure. Mapped to `{ error: { code, message } }` by the app error handler. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (code: string, message: string): AppError => new AppError(404, code, message);
export const conflict = (code: string, message: string): AppError => new AppError(409, code, message);
export const unauthorized = (message = 'Log in first'): AppError => new AppError(401, 'unauthorized', message);
