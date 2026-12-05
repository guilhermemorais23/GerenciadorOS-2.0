import type { FastifyBaseLogger } from "fastify";
import type { Mailer } from "./mailer.js";

/** Escapa texto para colocar dentro do HTML do e-mail (nome de empresa vem de usuário). */
const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const dateTime = (date: Date) =>
  date.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });

type Line = [label: string, value: string];

/** Monta um e-mail simples: título, linhas "rótulo: valor" e um link opcional. */
function layout(title: string, lines: Line[], link?: { label: string; url: string }) {
  const text = [
    title,
    "",
    ...lines.map(([l, v]) => `${l}: ${v}`),
    ...(link ? ["", `${link.label}: ${link.url}`] : []),
  ].join("\n");
  const rows = lines
    .map(
      ([l, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#64748b">${esc(l)}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`,
    )
    .join("");
  const button = link
    ? `<p style="margin-top:20px"><a href="${esc(link.url)}" style="background:#1264ed;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${esc(link.label)}</a></p>`
    : "";
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#0f172a"><h2 style="margin:0 0 12px">${esc(title)}</h2><table>${rows}</table>${button}<p style="margin-top:24px;color:#94a3b8;font-size:12px">Gerenciador OS 2.0 — aviso automático da plataforma</p></div>`;
  return { text, html };
}

/**
 * Alertas por e-mail para o dono da plataforma.
 * Nunca lança erro: falha de envio vai para o log e não atrapalha quem está usando o sistema.
 */
export class PlatformAlerts {
  constructor(
    private readonly mailer: Mailer,
    private readonly to: string | undefined,
    private readonly appUrl: string,
    private readonly log: FastifyBaseLogger,
  ) {}

  /**
   * Envia ao dono da plataforma. Devolve false só se o envio FALHOU (sem destinatário
   * configurado conta como "nada a fazer", devolve true).
   */
  private async send(subject: string, body: { text: string; html: string }): Promise<boolean> {
    if (!this.to) return true;
    // Nome de empresa vem do usuário: sem quebra de linha no assunto do e-mail.
    const safeSubject = subject.replace(/[\r\n]+/g, " ");
    try {
      await this.mailer.send({ to: this.to, subject: safeSubject, ...body });
      return true;
    } catch (err) {
      this.log.error({ err, subject: safeSubject }, "Falha ao enviar e-mail de alerta");
      return false;
    }
  }

  private companyUrl(organizationId: string) {
    return `${this.appUrl.replace(/\/$/, "")}/plataforma/empresas/${organizationId}`;
  }

  /** ✅ O responsável aceitou o convite: a empresa está usando o sistema. */
  organizationActivated(input: {
    organizationId: string;
    organizationName: string;
    ownerName: string;
    ownerEmail: string;
    at: Date;
  }) {
    return this.send(
      `✅ ${input.organizationName} ativou o acesso`,
      layout(
        `${input.organizationName} ativou o acesso`,
        [
          ["Responsável", input.ownerName],
          ["E-mail", input.ownerEmail],
          ["Quando", dateTime(input.at)],
        ],
        { label: "Ver empresa", url: this.companyUrl(input.organizationId) },
      ),
    );
  }

  /** ⚠️ Convite ainda não usado vence em até 24 horas. */
  invitationExpiring(input: {
    organizationId: string;
    organizationName: string;
    email: string;
    expiresAt: Date;
  }) {
    return this.send(
      `⚠️ Convite de ${input.organizationName} vence em breve`,
      layout(
        `O convite de ${input.organizationName} ainda não foi usado`,
        [
          ["Convidado", input.email],
          ["Vence em", dateTime(input.expiresAt)],
          ["O que fazer", "Lembre o responsável ou gere um novo link na tela da empresa"],
        ],
        { label: "Abrir empresa", url: this.companyUrl(input.organizationId) },
      ),
    );
  }

  /** ⏰ Convite venceu sem ser usado. */
  invitationExpired(input: {
    organizationId: string;
    organizationName: string;
    email: string;
    expiresAt: Date;
  }) {
    return this.send(
      `⏰ Convite de ${input.organizationName} venceu sem uso`,
      layout(
        `O convite de ${input.organizationName} venceu`,
        [
          ["Convidado", input.email],
          ["Venceu em", dateTime(input.expiresAt)],
          ["O que fazer", "Gere um novo link na tela da empresa e mande de novo"],
        ],
        { label: "Gerar novo link", url: this.companyUrl(input.organizationId) },
      ),
    );
  }

  /** 🔴 Erro inesperado novo (ou que voltou depois de resolvido). */
  systemError(input: {
    method: string;
    route: string;
    message: string;
    organizationName?: string;
    reopened: boolean;
    at: Date;
  }) {
    const title = input.reopened ? "Erro voltou a acontecer" : "Novo erro no sistema";
    return this.send(
      `🔴 ${title}: ${input.method} ${input.route}`,
      layout(
        title,
        [
          ["Onde", `${input.method} ${input.route}`],
          ["Mensagem", input.message.slice(0, 300)],
          ["Empresa", input.organizationName ?? "—"],
          ["Quando", dateTime(input.at)],
        ],
        { label: "Ver erros", url: `${this.appUrl.replace(/\/$/, "")}/plataforma/erros` },
      ),
    );
  }
}
