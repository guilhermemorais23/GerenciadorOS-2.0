import type { PrismaClient } from "../../database.js";
import { AppError } from "../../errors/app-error.js";
import { paginate } from "../../shared/pagination.js";
import { archivedFilter, isUniqueViolation, searchTerms } from "../../shared/registry.js";
import {
  documentIssue,
  type CreateCustomerInput,
  type ListCustomersQuery,
  type UpdateCustomerInput,
} from "./customers.schemas.js";

/** Campos que saem na API + contagem de OS do cliente (coluna "OS" da lista). */
const customerSelect = {
  id: true,
  type: true,
  name: true,
  document: true,
  email: true,
  phone: true,
  city: true,
  address: true,
  notes: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { workOrders: true } },
} as const;

/** Troca o `_count` do Prisma por um campo simples `workOrderCount`. */
function toCustomer<T extends { _count: { workOrders: number } }>({ _count, ...rest }: T) {
  return { ...rest, workOrderCount: _count.workOrders };
}

/**
 * Cadastro de clientes. TODA consulta recebe o organizationId da sessão e filtra por ele:
 * um cliente de outra empresa simplesmente "não existe" (404), nunca 403 — assim não se
 * revela nem que o id é válido.
 */
export class CustomersService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(organizationId: string, query: ListCustomersQuery) {
    const { text, digits } = searchTerms(query.search);
    const where = {
      organizationId,
      ...archivedFilter(query.status),
      ...(query.type ? { type: query.type } : {}),
      ...(text
        ? {
            OR: [
              { name: { contains: text } },
              { city: { contains: text } },
              { email: { contains: text } },
              // Documento e telefone ficam gravados só com dígitos: "(11) 9888" acha "119888...".
              ...(digits
                ? [{ document: { contains: digits } }, { phone: { contains: digits } }]
                : []),
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        select: customerSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.customer.count({ where }),
    ]);
    return paginate(rows.map(toCustomer), total, query);
  }

  async get(organizationId: string, id: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId },
      select: customerSelect,
    });
    if (!row) throw notFound();
    return toCustomer(row);
  }

  async create(organizationId: string, input: CreateCustomerInput) {
    await this.ensureDocumentFree(organizationId, input.document ?? null);
    try {
      const row = await this.prisma.customer.create({
        data: { ...input, organizationId },
        select: customerSelect,
      });
      return toCustomer(row);
    } catch (error) {
      // Corrida entre dois cadastros simultâneos: o @@unique do banco é a última barreira.
      if (isUniqueViolation(error)) await this.ensureDocumentFree(organizationId, input.document!);
      throw error;
    }
  }

  async update(organizationId: string, id: string, input: UpdateCustomerInput) {
    const current = await this.get(organizationId, id);
    // Valida tipo x documento com o resultado final (ex.: só trocou o tipo para Pessoa,
    // mas o documento gravado é um CNPJ -> recusa).
    const type = input.type ?? current.type;
    const document = input.document === undefined ? current.document : input.document;
    const issue = documentIssue(type, document);
    if (issue) {
      throw new AppError(400, "VALIDATION_ERROR", "Alguns campos são inválidos.", [
        { path: "document", message: issue },
      ]);
    }
    if (input.document) await this.ensureDocumentFree(organizationId, input.document, id);
    try {
      const row = await this.prisma.customer.update({
        where: { id, organizationId },
        data: input,
        select: customerSelect,
      });
      return toCustomer(row);
    } catch (error) {
      if (isUniqueViolation(error) && input.document)
        await this.ensureDocumentFree(organizationId, input.document, id);
      throw error;
    }
  }

  /** Arquivar = esconder das listas e da criação de OS. Histórico (OS antigas) preservado. */
  async setArchived(organizationId: string, id: string, archived: boolean) {
    const current = await this.get(organizationId, id);
    if (Boolean(current.archivedAt) === archived) return current; // já está como pedido
    const row = await this.prisma.customer.update({
      where: { id, organizationId },
      data: { archivedAt: archived ? new Date() : null },
      select: customerSelect,
    });
    return toCustomer(row);
  }

  /**
   * Documento é único dentro da empresa (inclusive entre arquivados). O 409 traz o
   * cliente existente para a tela oferecer "Abrir cadastro".
   */
  private async ensureDocumentFree(
    organizationId: string,
    document: string | null,
    exceptId?: string,
  ) {
    if (!document) return;
    const existing = await this.prisma.customer.findFirst({
      where: { organizationId, document, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true, name: true, archivedAt: true },
    });
    if (existing) {
      const label = document.length === 14 ? "CNPJ" : "CPF";
      throw new AppError(
        409,
        "CUSTOMER_DOCUMENT_TAKEN",
        `Já existe um cliente com este ${label}: ${existing.name}.`,
        { id: existing.id, name: existing.name, archived: existing.archivedAt !== null },
      );
    }
  }
}

function notFound() {
  return new AppError(404, "CUSTOMER_NOT_FOUND", "Cliente não encontrado.");
}
