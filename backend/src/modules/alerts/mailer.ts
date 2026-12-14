import type { FastifyBaseLogger } from "fastify";

/** Arquivo anexado ao e-mail (ex.: PDF da OS). */
export type MailAttachment = { filename: string; content: Buffer; contentType: string };

/** E-mail a ser enviado. */
export type MailMessage = {
  to: string;
  /** Cópia (ex.: "enviar uma cópia para mim"). */
  cc?: string[];
  /** Para onde vai a resposta do cliente (ex.: e-mail da empresa que enviou a OS). */
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  attachments?: MailAttachment[];
  /** Mensagem com link/segredo (ex.: convite): o LogMailer nunca grava o texto dela. */
  confidential?: boolean;
};

/** Quem envia e-mails. Trocável nos testes por um que só guarda em memória. */
export interface Mailer {
  /** false = não entrega de verdade (só registra no log). Ausente = entrega. */
  readonly delivers?: boolean;
  send(message: MailMessage): Promise<void>;
}

/** Envia pela API HTTP do Resend (https://resend.com/docs/api-reference/emails/send-email). */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: MailMessage) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        ...(message.cc?.length ? { cc: message.cc } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        subject: message.subject,
        text: message.text,
        html: message.html,
        // O Resend recebe o anexo em base64.
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: a.content.toString("base64"),
              })),
            }
          : {}),
      }),
      // Com anexo o envio demora mais; nunca deixa um envio travado segurando recursos.
      signal: AbortSignal.timeout(message.attachments?.length ? 30_000 : 10_000),
    });
    if (!response.ok) {
      // Não inclui o corpo inteiro: pode ecoar dados do e-mail.
      throw new Error(`Resend respondeu ${response.status}`);
    }
  }
}

/** Sem chave do Resend (desenvolvimento): só registra no log o que seria enviado. */
export class LogMailer implements Mailer {
  readonly delivers = false;

  constructor(private readonly log: FastifyBaseLogger) {}

  async send(message: MailMessage) {
    if (message.confidential) {
      // Convite: o texto traz o link de acesso, então nem assunto com texto nem corpo vão ao log.
      this.log.info(
        { kind: "convite", textChars: message.text.length },
        "E-mail de convite NÃO enviado (RESEND_API_KEY vazio) — conteúdo omitido por conter link de acesso",
      );
      return;
    }
    // Com anexo = relatório da OS para o cliente; sem anexo = alerta da plataforma.
    const kind = message.attachments?.length ? "relatório" : "alerta";
    this.log.info(
      {
        kind,
        subject: message.subject,
        // E-mail com anexo vai para o cliente: o texto (mensagem livre, endereços) não vai
        // para o log, só o tamanho. Alertas da plataforma (sem anexo) mostram o texto.
        ...(message.attachments?.length
          ? { textChars: message.text.length }
          : { text: message.text }),
        // Do anexo, só nome e tamanho (nunca o conteúdo no log).
        attachments: message.attachments?.map((a) => ({
          filename: a.filename,
          bytes: a.content.length,
        })),
      },
      `E-mail ${kind === "relatório" ? "do relatório" : "de alerta"} NÃO enviado (RESEND_API_KEY vazio) — conteúdo abaixo`,
    );
  }
}

/** Guarda os e-mails em memória (usado nos testes). */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage) {
    this.sent.push(message);
  }
}
