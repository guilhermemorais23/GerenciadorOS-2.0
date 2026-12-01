import type { PrismaClient } from "../../database.js";
import { paginate, type PaginationQuery } from "../../shared/pagination.js";

/** Campos que podem sair na API. Nunca incluir passwordHash. */
const publicUserFields = {
  id: true,
  name: true,
  email: true,
  role: true,
  lastLoginAt: true,
  archivedAt: true,
  createdAt: true,
} as const;

export class UsersService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Lista usuários SOMENTE da empresa informada (vinda da sessão). */
  async list(organizationId: string, query: PaginationQuery) {
    const where = {
      organizationId,
      ...(query.search
        ? { OR: [{ name: { contains: query.search } }, { email: { contains: query.search } }] }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: publicUserFields,
        orderBy: { name: "asc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginate(data, total, query);
  }
}
