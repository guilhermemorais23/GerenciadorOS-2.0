// Testes das regras puras do envio do PDF (lib/envios.ts): canal, status, acompanhamento,
// pedido repetido e corpo do envio.
import { describe, expect, it } from "vitest";
import {
  POLL_MAX_MS,
  SEND_CHANNELS,
  canOfferResend,
  deliveryPaths,
  deliveryStatusLabel,
  deliveryStatusTone,
  deliveryToast,
  duplicateNotice,
  isChannelAvailable,
  isFinalDeliveryStatus,
  pollStep,
  sendRequestBody,
} from "../lib/envios";

describe("canais do envio", () => {
  it("só o e-mail está disponível; WhatsApp e Ambos vêm depois", () => {
    expect(SEND_CHANNELS.map((c) => c.value)).toEqual(["EMAIL", "WHATSAPP", "BOTH"]);
    expect(isChannelAvailable("EMAIL")).toBe(true);
    expect(isChannelAvailable("WHATSAPP")).toBe(false);
    expect(isChannelAvailable("BOTH")).toBe(false);
  });
});

describe("status do envio", () => {
  it("dá o rótulo de cada status", () => {
    expect(deliveryStatusLabel("PENDING")).toBe("Na fila");
    expect(deliveryStatusLabel("SENDING")).toBe("Enviando");
    expect(deliveryStatusLabel("SENT")).toBe("Enviado");
    expect(deliveryStatusLabel("FAILED")).toBe("Falhou");
    expect(deliveryStatusLabel("OUTRO")).toBe("OUTRO");
  });

  it("dá a cor do selo", () => {
    expect(deliveryStatusTone("SENT")).toBe("green");
    expect(deliveryStatusTone("FAILED")).toBe("red");
    expect(deliveryStatusTone("SENDING")).toBe("blue");
    expect(deliveryStatusTone("PENDING")).toBe("gray");
  });

  it("sabe quando o envio terminou", () => {
    expect(isFinalDeliveryStatus("SENT")).toBe(true);
    expect(isFinalDeliveryStatus("FAILED")).toBe(true);
    expect(isFinalDeliveryStatus("PENDING")).toBe(false);
    expect(isFinalDeliveryStatus("SENDING")).toBe(false);
  });
});

describe("acompanhamento do envio", () => {
  const startedAt = 1_000_000;

  it("para e avisa quando sai ou falha", () => {
    expect(pollStep({ status: "SENT", startedAt, now: startedAt + 2_000 })).toBe("sent");
    expect(pollStep({ status: "FAILED", startedAt, now: startedAt + 2_000 })).toBe("failed");
  });

  it("continua enquanto está na fila ou enviando", () => {
    expect(pollStep({ status: "PENDING", startedAt, now: startedAt + 2_000 })).toBe("continue");
    expect(pollStep({ status: "SENDING", startedAt, now: startedAt + 60_000 })).toBe("continue");
    // Consulta que falhou (rede): tenta de novo na próxima volta.
    expect(pollStep({ status: null, startedAt, now: startedAt + 4_000 })).toBe("continue");
  });

  it("desiste depois de cerca de 2 minutos", () => {
    expect(POLL_MAX_MS).toBe(120_000);
    expect(pollStep({ status: "PENDING", startedAt, now: startedAt + POLL_MAX_MS })).toBe(
      "timeout",
    );
    expect(pollStep({ status: null, startedAt, now: startedAt + 5_000, maxMs: 5_000 })).toBe(
      "timeout",
    );
    // Mesmo no limite, se já saiu, avisa que saiu.
    expect(pollStep({ status: "SENT", startedAt, now: startedAt + POLL_MAX_MS * 2 })).toBe("sent");
  });

  it("monta o texto do aviso", () => {
    expect(
      deliveryToast({ step: "sent", orderCode: "OS-00042", destination: "mariana@x.com" }),
    ).toEqual({ tone: "success", text: "Relatório da OS-00042 enviado para mariana@x.com" });
    const failed = deliveryToast({
      step: "failed",
      orderCode: "OS-00042",
      destination: "mariana@x.com",
      lastError: "Resend respondeu 500",
    });
    expect(failed.tone).toBe("error");
    expect(failed.text).toMatch(/Não foi possível enviar o relatório da OS-00042/);
    expect(failed.text).toMatch(/Motivo: Resend respondeu 500\./);
    expect(
      deliveryToast({ step: "failed", orderCode: "OS-1", destination: "a@b.com" }).text,
    ).not.toMatch(/Motivo/);
    expect(deliveryToast({ step: "timeout", orderCode: "OS-1", destination: "a@b.com" })).toEqual({
      tone: "info",
      text: "O envio da OS-1 ainda está na fila. Confira a lista de envios daqui a pouco.",
    });
  });
});

describe("pedido repetido e reenvio", () => {
  it("avisa que o envio já existe", () => {
    expect(duplicateNotice("PENDING")).toMatch(/já está na fila/);
    expect(duplicateNotice("SENDING")).toMatch(/já está na fila/);
    expect(duplicateNotice("SENT")).toMatch(/já foi enviado/);
  });

  it("só oferece reenviar o que já saiu", () => {
    expect(canOfferResend("SENT")).toBe(true);
    expect(canOfferResend("PENDING")).toBe(false);
    expect(canOfferResend("SENDING")).toBe(false);
    expect(canOfferResend("FAILED")).toBe(false);
  });
});

describe("corpo do envio", () => {
  it("limpa o e-mail, troca mensagem vazia por null e leva o canal", () => {
    expect(
      sendRequestBody({ to: " a@b.com ", message: "  ", copyToMe: true, channel: "EMAIL" }),
    ).toEqual({ to: "a@b.com", message: null, copyToMe: true, channel: "EMAIL" });
    expect(
      sendRequestBody({ to: "a@b.com", message: " Oi ", copyToMe: false, channel: "EMAIL" })
        .message,
    ).toBe("Oi");
  });

  it("só manda resend quando é reenvio de propósito", () => {
    const base = { to: "a@b.com", message: "", copyToMe: false, channel: "EMAIL" as const };
    expect(sendRequestBody(base)).not.toHaveProperty("resend");
    expect(sendRequestBody({ ...base, resend: false })).not.toHaveProperty("resend");
    expect(sendRequestBody({ ...base, resend: true }).resend).toBe(true);
  });

  it("monta os caminhos da API", () => {
    expect(deliveryPaths.send("o 1")).toBe("/api/v1/work-orders/o%201/reports/send");
    expect(deliveryPaths.list("o1")).toBe("/api/v1/work-orders/o1/reports/deliveries");
    expect(deliveryPaths.one("o1", "d/2")).toBe("/api/v1/work-orders/o1/reports/deliveries/d%2F2");
  });
});
