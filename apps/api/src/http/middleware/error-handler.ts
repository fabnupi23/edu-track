import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError, type ErrorDetail, NotFoundError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";

interface ErrorBody {
  status: number;
  code: string;
  message: string;
  details?: ErrorDetail[];
  data?: unknown;
}

function hasProperty<K extends string>(value: unknown, key: K): value is Record<K, unknown> {
  return typeof value === "object" && value !== null && key in value;
}

/** Maps any thrown value to a client-safe response. Unknown errors never leak details. */
export function toErrorBody(error: unknown): ErrorBody {
  if (error instanceof AppError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      ...(error.data === undefined ? {} : { data: error.data }),
    };
  }
  if (hasProperty(error, "type")) {
    // Errors raised by express.json() / body-parser.
    if (error.type === "entity.parse.failed") {
      return { status: 400, code: "invalid_json", message: "Request body is not valid JSON" };
    }
    if (error.type === "entity.too.large") {
      return { status: 413, code: "payload_too_large", message: "Request body is too large" };
    }
  }
  return { status: 500, code: "internal_error", message: "Internal server error" };
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new NotFoundError("Route not found"));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, _next) => {
    const body = toErrorBody(error);
    const log = (req as { log?: Logger }).log ?? logger;
    if (body.status >= 500) {
      log.error({ err: error }, "unhandled error");
    }
    const { status, ...payload } = body;
    res
      .status(status)
      .json({ error: { ...payload, requestId: typeof req.id === "string" ? req.id : "" } });
  };
}
