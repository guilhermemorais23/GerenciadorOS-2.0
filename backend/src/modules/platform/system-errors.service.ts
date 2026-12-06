import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";

const notFound = () => new AppError(404, "SYSTEM_ERROR_NOT_FOUND", "Erro não encontrado.");

/** Consulta e resolução dos erros agrupados, para o dono da plataforma. */
export class SystemErrorsService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(query: { status: "open" | "resolved" | "all"; page: number; pageSize: number }) {
    const where =
      query.status === "open"
        ? { resolvedAt: null }
        : query.status === "resolved"
          ? { resolvedAt: { not: null } }
          : {};
    const [items, total, open] = await Promise.all([
      this.prisma.systemError.findMany({
        where,
        orderBy: { lastSeenAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        // O stack fica só no detalhe, para a lista ser leve.
        select: {
          id: true,
          method: true,
          route: true,
          errorName: true,
          message: true,
          organizationId: true,
          count: true,
          firstSeenAt: true,
          lastSeenAt: true,
          resolvedAt: true,
        },
      }),
      this.prisma.systemError.count({ where }),
      this.prisma.systemError.count({ where: { resolvedAt: null } }),
    ]);
    const names = await this.organizationNames(items.map((i) => i.organizationId));
    return {
      items: items.map((item) => ({
        ...item,
        organizationName: item.organizationId ? (names.get(item.organizationId) ?? null) : null,
      })),
      total,
      open,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async detail(id: string) {
    // A impressão digital é interna: não sai na API.
    const item = await this.prisma.systemError.findUnique({
      where: { id },
      omit: { fingerprint: true },
    });
    if (!item) throw notFound();
    const names = await this.organizationNames([item.organizationId]);
    return {
      ...item,
      organizationName: item.organizationId ? (names.get(item.organizationId) ?? null) : null,
    };
  }

  async resolve(id: string) {
    const result = await this.prisma.systemError.updateMany({
      where: { id },
      data: { resolvedAt: new Date() },
    });
    if (result.count === 0) throw notFound();
    return this.detail(id);
  }

  private async organizationNames(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (unique.length === 0) return new Map<string, string>();
    const orgs = await this.prisma.organization.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(orgs.map((o) => [o.id, o.name]));
  }
}
