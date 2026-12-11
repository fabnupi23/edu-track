export interface ErrorDetail {
  path: string;
  message: string;
}

/** Base class for errors that map to an HTTP response. Messages are safe to show to clients. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
    /** Extra machine-readable data for the client (e.g. the current values on a conflict). */
    readonly data?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Request validation failed", details?: ErrorDetail[]) {
    super(400, "validation_error", message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super(401, "unauthorized", message);
  }
}

/** The caller may see the resource but not perform this action on it. */
export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action") {
    super(403, "forbidden", message);
  }
}

/** Also used for resources the caller may not see, so their existence is not revealed. */
export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(404, "not_found", message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = "conflict", details?: ErrorDetail[], data?: unknown) {
    super(409, code, message, details, data);
  }
}
