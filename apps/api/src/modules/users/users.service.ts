import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { type PrismaClient, isUniqueViolation } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { Activation, AuthService, AuthUser, Role } from "../auth/auth.service.js";
import type { CreateUserInput, ListUsersInput, UpdateUserInput } from "./users.schemas.js";

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** pending: not activated yet; active: can sign in; inactive: deactivated by an administrator. */
  status: "pending" | "active" | "inactive";
  studentCode: string | null;
  department: string | null;
  createdAt: Date;
  activatedAt: Date | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

const SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  active: true,
  studentCode: true,
  department: true,
  createdAt: true,
  activatedAt: true,
} as const;

type UserRow = Prisma.UserGetPayload<{ select: typeof SELECT }>;

export function toUserDto(row: UserRow): UserDto {
  const { active, ...rest } = row;
  return { ...rest, status: !active ? "inactive" : row.activatedAt ? "active" : "pending" };
}

export class UsersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auth: AuthService,
  ) {}

  async list(input: ListUsersInput): Promise<Page<UserDto>> {
    const where: Prisma.UserWhereInput = {
      ...(input.role ? { role: input.role } : {}),
      ...(input.active ? { active: input.active === "true" } : {}),
      ...(input.q
        ? {
            OR: [
              { name: { contains: input.q, mode: "insensitive" } },
              { email: { contains: input.q, mode: "insensitive" } },
              { studentCode: { contains: input.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: SELECT,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows.map(toUserDto), total, page: input.page, pageSize: input.pageSize };
  }

  async get(id: string): Promise<UserDto> {
    const row = await this.prisma.user.findUnique({ where: { id }, select: SELECT });
    if (!row) throw new NotFoundError("User not found");
    return toUserDto(row);
  }

  /** Creates the account without a password and returns its one-time activation token. */
  async create(input: CreateUserInput): Promise<{ user: UserDto; activation: Activation }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.user.create({
          data: {
            email: input.email,
            name: input.name,
            role: input.role,
            studentCode: input.studentCode ?? null,
            department: input.department ?? null,
          },
          select: SELECT,
        });
        const activation = await this.auth.issueActivation(row.id, tx);
        return { user: toUserDto(row), activation };
      });
    } catch (error) {
      throw this.uniqueConflict(error);
    }
  }

  async update(actor: AuthUser, id: string, input: UpdateUserInput): Promise<UserDto> {
    const existing = await this.get(id);
    if (input.active === false && id === actor.id) {
      // Also guarantees that at least one administrator always remains active.
      throw new ForbiddenError("You cannot deactivate your own account");
    }
    if (input.studentCode !== undefined && existing.role !== "STUDENT") {
      throw new ValidationError("Request validation failed", [
        { path: "studentCode", message: "is only for students" },
      ]);
    }
    if (input.department !== undefined && existing.role !== "TEACHER") {
      throw new ValidationError("Request validation failed", [
        { path: "department", message: "is only for teachers" },
      ]);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.user.update({ where: { id }, data: input, select: SELECT });
        if (input.active === false) await this.auth.revokeAll(id, tx);
        return toUserDto(row);
      });
    } catch (error) {
      throw this.uniqueConflict(error);
    }
  }

  /** New activation token: completes a pending account or resets a forgotten password. */
  async reissueActivation(id: string): Promise<Activation> {
    const user = await this.get(id);
    if (user.status === "inactive") {
      throw new ConflictError("Reactivate the account before issuing an activation link");
    }
    return this.auth.issueActivation(id);
  }

  private uniqueConflict(error: unknown): unknown {
    if (!isUniqueViolation(error)) return error;
    const target = JSON.stringify((error as { meta?: unknown }).meta ?? "");
    return target.includes("student_code") || target.includes("studentCode")
      ? new ConflictError("Another student already has this code")
      : new ConflictError("An account with this email already exists");
  }
}
