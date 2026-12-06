import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { archivedFilter, isUniqueViolation, searchTerms } from "../../shared/registry.js";
import type {
  CreateServiceInput,
  ListServicesQuery,
  UpdateServiceInput,
} from "./services.schemas.js";

const serviceSelect = {
  id: true,
  name: true,
  category: true,
  description: true,
  estimatedMinutes: true,
  basePriceCents: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Compara nomes sem diferenciar maiúsculas/minúsculas nem espaços repetidos. */
function nameKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

/**
 * Tabela de serviços e preços de referência. Nome único dentro da empresa (inclusive
 * entre arquivados). Sempre filtrado pela empresa da sessão.
 */
export class ServicesService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(organizationId: string, query: ListServicesQuery) {
    const { text } = searchTerms(query.search);
    const where = {
      organizationId,
      ...archivedFilter(query.status),
      ...(query.category ? { category: query.category } : {}),
      ...(text
        ? {
            OR: [
              { name: { contains: text } },
              { category: { contains: text } },
              { description: { contains: text } },
            ],
          }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.service.findMany({
        where,
        select: serviceSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.service.count({ where }),
    ]);
    return paginate(data, total, query);
  }

  async get(organizationId: string, id: string) {
    const row = await this.prisma.service.findFirst({
      where: { id, organizationId },
      select: serviceSelect,
    });
    if (!row) throw new AppError(404, "SERVICE_NOT_FOUND", "Serviço não encontrado.");
    return row;
  }

  /** Categorias já usadas pela empresa (serviços ativos) — alimenta o filtro da lista. */
  async categories(organizationId: string) {
    const rows = await this.prisma.service.findMany({
      where: { organizationId, archivedAt: null, category: { not: null } },
      select: { category: true },
      distinct: ["category"],
      orderBy: { category: "asc" },
    });
    return { data: rows.map((r) => r.category as string) };
  }

  async create(organizationId: string, input: CreateServiceInput) {
    await this.ensureNameFree(organizationId, input.name);
    try {
      return await this.prisma.service.create({
        data: { ...input, organizationId },
        select: serviceSelect,
      });
    } catch (error) {
      // Corrida entre dois cadastros simultâneos: o @@unique do banco é a última barreira.
      if (isUniqueViolation(error)) await this.ensureNameFree(organizationId, input.name);
      throw error;
    }
  }

  async update(organizationId: string, id: string, input: UpdateServiceInput) {
    await this.get(organizationId, id);
    if (input.name) await this.ensureNameFree(organizationId, input.name, id);
    try {
      // Mudar o preço aqui não mexe em OS já abertas: a OS guardará o próprio valor (Fase D).
      return await this.prisma.service.update({
        where: { id, organizationId },
        data: input,
        select: serviceSelect,
      });
    } catch (error) {
      if (isUniqueViolation(error) && input.name)
        await this.ensureNameFree(organizationId, input.name, id);
      throw error;
    }
  }

  /** Arquivar tira o serviço da lista ao abrir uma OS; as OS antigas continuam com ele. */
  async setArchived(organizationId: string, id: string, archived: boolean) {
    const current = await this.get(organizationId, id);
    if (Boolean(current.archivedAt) === archived) return current;
    return this.prisma.service.update({
      where: { id, organizationId },
      data: { archivedAt: archived ? new Date() : null },
      select: serviceSelect,
    });
  }

  /**
   * O índice do banco só pega nomes idênticos; "Instalação" e "instalação" seriam
   * diferentes para ele. Por isso comparamos aqui sem diferenciar maiúsculas. A tabela de
   * serviços de uma empresa é pequena, então ler só id/nome/arquivado é barato.
   */
  private async ensureNameFree(organizationId: string, name: string, exceptId?: string) {
    const key = nameKey(name);
    const rows = await this.prisma.service.findMany({
      where: { organizationId, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true, name: true, archivedAt: true },
    });
    const existing = rows.find((r) => nameKey(r.name) === key);
    if (existing) {
      throw new AppError(
        409,
        "SERVICE_NAME_TAKEN",
        `Já existe um serviço com este nome: ${existing.name}.`,
        { id: existing.id, name: existing.name, archived: existing.archivedAt !== null },
      );
    }
  }
}
