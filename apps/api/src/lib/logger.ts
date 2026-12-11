import { type DestinationStream, pino, type Logger } from "pino";

export type { Logger };

/** Creates the JSON logger; `destination` defaults to stdout (tests pass an in-memory stream). */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: "edutrack-api" },
      timestamp: pino.stdTimeFunctions.isoTime,
      // Defence in depth: credentials must never reach the logs.
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          'res.headers["set-cookie"]',
          "password",
          "refreshToken",
          "*.refreshToken",
          "token",
          "*.token",
          "currentPassword",
          "newPassword",
          "*.password",
        ],
        censor: "[REDACTED]",
      },
    },
    destination,
  );
}
