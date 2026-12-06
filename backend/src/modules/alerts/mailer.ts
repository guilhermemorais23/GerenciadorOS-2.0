import type { FastifyBaseLogger } from "fastify";

/** E-mail a ser enviado. */
export type MailMessage = { to: string; subject: string; text: string; html: string };

/** Quem envia e-mails. Trocável nos testes por um que só guarda em memória. */
export interface Mailer {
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
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      // Nunca deixa um envio travado segurando recursos.
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      // Não inclui o corpo inteiro: pode ecoar dados do e-mail.
      throw new Error(`Resend respondeu ${response.status}`);
    }
  }
}

/** Sem chave do Resend (desenvolvimento): só registra no log o que seria enviado. */
export class LogMailer implements Mailer {
  constructor(private readonly log: FastifyBaseLogger) {}

  async send(message: MailMessage) {
    this.log.info(
      { subject: message.subject, text: message.text },
      "E-mail de alerta NÃO enviado (RESEND_API_KEY vazio) — conteúdo abaixo",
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
