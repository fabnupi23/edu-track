import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";

export { Prisma, PrismaClient };

/** Client or interactive-transaction client: services accept either. */
export type Db = PrismaClient | Prisma.TransactionClient;

/**
 * The driver adapter exchanges timestamps as UTC wall-clock text without an offset, which the
 * server interprets in the session time zone. Pinning every session to UTC keeps stored
 * instants correct whatever the server or host time zone is.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, options: "-c TimeZone=UTC" }),
  });
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003";
}
