import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { archivedFilter, searchTerms } from "../../shared/registry.js";
import { cutTechnicianAccess } from "./technician-access.service.js";
import type {
  CreateTechnicianInput,
  ListTechniciansQuery,
  UpdateTechnicianInput,
} from "./technicians.schemas.js";

/** Campos que saem na API. O userId não sai: vira só "tem acesso ao app" (hasAccess). */
const technicianSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  specialty: true,
  city: true,
  notes: true,
  userId: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** OS que já terminaram (contam como "concluídas"); as demais, menos canceladas, são "ativas". */
const DONE_STATUSES = ["COMPLETED"];
const INACTIVE_STATUSES = ["COMPLETED", "CANCELED"];

type TechnicianRow = { id: string; userId: string | null } & Record<string, unknown>;

/**
 * Cadastro de técnicos (só no plano Equipe — a permissão technicians:* não existe no
 * plano Básico, então requirePermission já recusa). Sempre filtrado pela empresa da sessão.
 */
export class TechniciansService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(organizationId: string, query: ListTechniciansQuery) {
    const { text, digits } = searchTerms(query.search);
    const where = {
      organizationId,
      ...archivedFilter(query.status),
      ...(query.specialty ? { specialty: query.specialty } : {}),
      ...(text
        ? {
            OR: [
              { name: { contains: text } },
              { city: { contains: text } },
              { email: { contains: text } },
              { specialty: { contains: text } },
              ...(digits ? [{ phone: { contains: digits } }] : []),
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.technician.findMany({
        where,
        select: technicianSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.technician.count({ where }),
    ]);
    return paginate(await this.withCounts(organizationId, rows), total, query);
  }

  async get(organizationId: string, id: string) {
    const row = await this.findOwned(organizationId, id);
    const [technician] = await this.withCounts(organizationId, [row]);
    // withCounts devolve um item por linha de entrada; o "!" só informa isso ao TypeScript.
    return technician!;
  }

  /** Especialidades já usadas pela empresa (técnicos ativos) — alimenta o filtro da lista. */
  async specialties(organizationId: string) {
    const rows = await this.prisma.technician.findMany({
      where: { organizationId, archivedAt: null, specialty: { not: null } },
      select: { specialty: true },
      distinct: ["specialty"],
      orderBy: { specialty: "asc" },
    });
    return { data: rows.map((r) => r.specialty as string) };
  }

  async create(organizationId: string, input: CreateTechnicianInput) {
    const row = await this.prisma.technician.create({
      data: { ...input, organizationId },
      select: technicianSelect,
    });
    return this.get(organizationId, row.id);
  }

  async update(organizationId: string, id: string, input: UpdateTechnicianInput) {
    await this.findOwned(organizationId, id);
    await this.prisma.technician.update({ where: { id, organizationId }, data: input });
    return this.get(organizationId, id);
  }

  /** Arquivar tira o técnico da lista e de "atribuir OS"; as OS antigas mantêm o nome. */
  async setArchived(organizationId: string, id: string, archived: boolean) {
    const current = await this.findOwned(organizationId, id);
    if (Boolean(current.archivedAt) !== archived) {
      // Arquivar corta o acesso ao app na mesma transação; desarquivar NÃO devolve o acesso
      // (é preciso convidar de novo).
      await this.prisma.$transaction(async (tx) => {
        // O vínculo vem do próprio update: um convite feito neste instante também é cortado.
        const { userId } = await tx.technician.update({
          where: { id, organizationId },
          data: { archivedAt: archived ? new Date() : null },
          select: { userId: true },
        });
        if (archived && userId) await cutTechnicianAccess(tx, organizationId, userId);
      });
    }
    return this.get(organizationId, id);
  }

  private async findOwned(organizationId: string, id: string) {
    const row = await this.prisma.technician.findFirst({
      where: { id, organizationId },
      select: technicianSelect,
    });
    if (!row) throw new AppError(404, "TECHNICIAN_NOT_FOUND", "Técnico não encontrado.");
    return row;
  }

  /**
   * Acrescenta os contadores de OS ativas e concluídas (preparado para a Fase D) com UMA
   * consulta agrupada para a página inteira, em vez de uma por técnico.
   */
  private async withCounts<T extends TechnicianRow>(organizationId: string, rows: T[]) {
    const ids = rows.map((r) => r.id);
    const groups = ids.length
      ? await this.prisma.workOrder.groupBy({
          by: ["technicianId", "status"],
          where: { organizationId, technicianId: { in: ids } },
          _count: { _all: true },
        })
      : [];
    // "Com acesso" = conta com senha e não arquivada (convite pendente ou removido não conta).
    const userIds = rows.flatMap((r) => (r.userId ? [r.userId] : []));
    const activeUsers = new Set(
      userIds.length
        ? (
            await this.prisma.user.findMany({
              where: {
                id: { in: userIds },
                organizationId,
                archivedAt: null,
                passwordHash: { not: null },
              },
              select: { id: true },
            })
          ).map((u) => u.id)
        : [],
    );
    return rows.map(({ userId, ...rest }) => {
      let activeWorkOrders = 0;
      let completedWorkOrders = 0;
      for (const g of groups) {
        if (g.technicianId !== rest.id) continue;
        if (DONE_STATUSES.includes(g.status)) completedWorkOrders += g._count._all;
        else if (!INACTIVE_STATUSES.includes(g.status)) activeWorkOrders += g._count._all;
      }
      return {
        ...rest,
        hasAccess: userId !== null && activeUsers.has(userId),
        activeWorkOrders,
        completedWorkOrders,
      };
    });
  }
}
