/**
 * Wraps Express 4 async route handlers so rejected promises are forwarded to error middleware.
 */
export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Base application error with explicit HTTP status code for centralized handling.
 */
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.statusCode = status;
  }
}
