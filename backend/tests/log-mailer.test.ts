// LogMailer (sem RESEND_API_KEY): a mensagem do log diz o tipo certo de e-mail.
// Com anexo = relatório da OS para o cliente (sem o texto no log); sem anexo = alerta.
import type { FastifyBaseLogger } from "fastify";
import { describe, expect, it, vi } from "vitest";
import { LogMailer } from "../src/modules/alerts/mailer.js";

function fakeLog() {
  const info = vi.fn();
  return { log: { info } as unknown as FastifyBaseLogger, info };
}

describe("LogMailer", () => {
  it("relatório (com anexo): diz que é o relatório e não grava o texto", async () => {
    const { log, info } = fakeLog();
    await new LogMailer(log).send({
      to: "cliente@exemplo.com",
      subject: "Relatório OS-00001",
      text: "mensagem livre do técnico",
      html: "<p>x</p>",
      attachments: [
        { filename: "Relatorio-OS-00001.pdf", content: Buffer.from("pdf"), contentType: "a" },
      ],
    });
    const [fields, message] = info.mock.calls[0]!;
    expect(message).toBe(
      "E-mail do relatório NÃO enviado (RESEND_API_KEY vazio) — conteúdo abaixo",
    );
    expect(message).not.toMatch(/alerta/);
    expect(fields).toMatchObject({ kind: "relatório", textChars: 25 });
    expect(fields).not.toHaveProperty("text");
  });

  it("alerta (sem anexo): diz que é alerta e mostra o texto", async () => {
    const { log, info } = fakeLog();
    await new LogMailer(log).send({
      to: "dono@exemplo.com",
      subject: "Alerta",
      text: "erro no servidor",
      html: "<p>x</p>",
    });
    const [fields, message] = info.mock.calls[0]!;
    expect(message).toBe("E-mail de alerta NÃO enviado (RESEND_API_KEY vazio) — conteúdo abaixo");
    expect(fields).toMatchObject({ kind: "alerta", text: "erro no servidor" });
  });
});
