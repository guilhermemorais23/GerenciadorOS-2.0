// Busca da barra do topo para o dono da plataforma: empresas e erros do sistema.
// Só o que ele já vê nas telas da plataforma; nenhum dado de trabalho das empresas
// (clientes, OS, funcionários) entra aqui.
import type { PrismaClient } from "../../database.js";
import { foldText, searchTerms } from "../../shared/registry.js";
import {
  documentDigits,
  joinDetail,
  matchesFolded,
  MAX_PER_GROUP,
  MIN_QUERY_LENGTH,
  SCAN_LIMIT,
} from "../search/search-rules.js";

/** Mesmo formato da busca das empresas, para a barra do topo usar a mesma lista. */
export type PlatformSearchItem = {
  type: "company" | "systemError";
  id: string;
  code: null;
  label: string;
  detail: string;
  href: string;
};
export type PlatformSearchResponse = {
  groups: { key: "companies" | "errors"; items: PlatformSearchItem[] }[];
};

/** Mensagem de erro pode ser enorme; na lista basta o começo. */
const MAX_LABEL_LENGTH = 200;

export class PlatformSearchService {
  constructor(private readonly prisma: PrismaClient) {}

  async search(query: string): Promise<PlatformSearchResponse> {
    const { text } = searchTerms(query);
    const folded = foldText(text);
    // Termo que ficou curto depois da limpeza (ex.: "%%") não busca nada.
    const tooShort = folded.length < MIN_QUERY_LENGTH;
    const [companies, errors] = tooShort
      ? [[], []]
      : await Promise.all([this.companies(text, folded), this.errors(folded)]);
    return {
      groups: [
        { key: "companies", items: companies },
        { key: "errors", items: errors },
      ],
    };
  }

  /** Empresas por nome, responsável (nome ou e-mail) e CNPJ/CPF, sem diferença de acento. */
  private async companies(text: string, folded: string): Promise<PlatformSearchItem[]> {
    const digits = documentDigits(text);
    // Compara em memória porque o LIKE do SQLite não ignora acento.
    const rows = await this.prisma.organization.findMany({
      orderBy: { createdAt: "desc" },
      take: SCAN_LIMIT,
      select: {
        id: true,
        name: true,
        status: true,
        document: true,
        users: { where: { role: "OWNER" }, select: { name: true, email: true } },
      },
    });
    return rows
      .filter(
        (org) =>
          matchesFolded(folded, org.name, ...org.users.flatMap((u) => [u.name, u.email])) ||
          (digits !== null && org.document?.includes(digits)),
      )
      .slice(0, MAX_PER_GROUP)
      .map((org) => ({
        type: "company",
        id: org.id,
        code: null,
        label: org.name,
        detail: joinDetail(
          org.users[0]?.name,
          org.users[0]?.email,
          org.status === "SUSPENDED" ? "Suspensa" : null,
        ),
        href: `/plataforma/empresas/${encodeURIComponent(org.id)}`,
      }));
  }

  /** Erros por mensagem, tipo ou rota; os em aberto primeiro. Nunca devolve o stack. */
  private async errors(folded: string): Promise<PlatformSearchItem[]> {
    const rows = await this.prisma.systemError.findMany({
      orderBy: { lastSeenAt: "desc" },
      take: SCAN_LIMIT,
      select: {
        id: true,
        method: true,
        route: true,
        errorName: true,
        message: true,
        resolvedAt: true,
      },
    });
    const found = rows.filter((e) =>
      matchesFolded(folded, `${e.errorName}: ${e.message}`, `${e.method} ${e.route}`),
    );
    return [...found.filter((e) => !e.resolvedAt), ...found.filter((e) => e.resolvedAt)]
      .slice(0, MAX_PER_GROUP)
      .map((e) => ({
        type: "systemError",
        id: e.id,
        code: null,
        label: `${e.errorName}: ${e.message}`.slice(0, MAX_LABEL_LENGTH),
        detail: joinDetail(`${e.method} ${e.route}`, e.resolvedAt ? "Resolvido" : "Em aberto"),
        href: `/plataforma/erros?erro=${encodeURIComponent(e.id)}`,
      }));
  }
}
