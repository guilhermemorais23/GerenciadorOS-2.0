// Envio do PDF da OS pela GESTÃO, com fila persistida (Fase E, etapa 2):
// - quem envia (gestão sim; técnico e financeiro não);
// - clique duplo devolve o mesmo envio (deduplicated) e sai 1 e-mail; reenvio de propósito;
// - WhatsApp/Ambos ainda indisponíveis (422);
// - falha do e-mail: 3 tentativas e depois FAILED com evento no histórico;
// - reinício do servidor: PENDING/SENDING gravados saem uma vez só;
// - ordem de chegada (FIFO), limites diários, histórico, sino e isolamento entre empresas;
// - recusa 4xx do Resend (menos 429) é permanente; envio preso em SENDING volta para a fila;
// - lista sem a mensagem livre e com a cópia só para a gestão; anexo com o nome do download.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { MemoryMailer, type MailMessage } from "../src/modules/alerts/mailer.js";
import { ReportDeliveryQueue, type QueuedDelivery } from "../src/modules/reports/delivery-queue.js";
import {
  deliveryKeyBase,
  deliveryRequestPlan,
  isPermanentDeliveryError,
  PermanentDeliveryError,
  shortDeliveryError,
} from "../src/modules/reports/delivery-rules.js";
import { SEND_LIMITS } from "../src/modules/reports/reports.service.js";
import { MemoryStorage } from "../src/modules/storage/file-storage.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

/** E-mail que pode ser "quebrado" para simular o Resend fora do ar. */
class FlakyMailer extends MemoryMailer {
  failing = false;
  attempts = 0;
  override async send(message: MailMessage) {
    this.attempts += 1;
    if (this.failing) throw new Error("Resend respondeu 500");
    return super.send(message);
  }
}

let app: FastifyInstance;
let prisma: PrismaClient;
const mailer = new FlakyMailer();
const storage = new MemoryStorage();

beforeAll(async () => {
  ({ app, prisma } = await testApp(
    { LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000", APP_URL: "https://app.exemplo.com" },
    undefined,
    mailer,
    storage,
  ));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Method = "GET" | "POST" | "PATCH";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

async function company(name = "Climatiza Bem Serviços Ltda", plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma, name);
  await prisma.organization.update({
    where: { id: org.id },
    data: { plan, email: "contato@climatiza.exemplo" },
  });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER", name: "Gestor Gil" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN", name: "Carlos" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Henrique", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Mariana Souza Lima" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Limpeza de split", basePriceCents: 18000 },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, plan, owner, manager, tech, customer, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

/** OS concluída (com PDF pronto). */
async function completedOrder(c: Company) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Ar-condicionado pingando",
    // No plano Básico não há atribuição de técnico (o dono faz o serviço).
    ...(c.plan === "TEAM" ? { technicianId: c.tech.id } : {}),
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
  });
  if (res.statusCode !== 201) throw new Error(`criar OS: ${res.statusCode} ${res.body}`);
  // A "Nova OS" direta já nasce com o orçamento aprovado pela gestão (Fase F).
  const os = res.json() as { id: string; code: string };
  for (const status of ["IN_PROGRESS", "COMPLETED"]) {
    const r = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status });
    if (r.statusCode !== 200) throw new Error(`${status}: ${r.statusCode} ${r.body}`);
  }
  const report = await prisma.workOrderReport.findFirstOrThrow({
    where: { workOrderId: os.id, status: "READY" },
  });
  return { ...os, reportId: report.id, sha256: report.sha256 };
}

/**
 * A rota de envio tem limite de 10 por minuto por IP. Cada usuário do teste ganha o próprio
 * IP (como pessoas em lugares diferentes), assim um teste não esgota o limite do outro.
 */
const ips = new Map<string, string>();
const ipOf = (cookie: string) => {
  if (!ips.has(cookie))
    ips.set(cookie, `10.0.${Math.floor(ips.size / 250)}.${(ips.size % 250) + 1}`);
  return ips.get(cookie)!;
};
const send = (cookie: string, id: string, body: Record<string, unknown> = {}) =>
  app.inject({
    method: "POST",
    url: `/api/v1/work-orders/${id}/reports/send`,
    headers: { cookie },
    remoteAddress: ipOf(cookie),
    payload: { to: "cliente@exemplo.com", ...body },
  });

/** Espera a fila do app esvaziar. */
const drain = (target: FastifyInstance = app) => target.reportDeliveries.drain();

/** Envio gravado direto no banco (simula fila antiga ao reiniciar). */
async function insertDelivery(
  c: Company,
  os: { id: string; reportId: string },
  data: { status?: string; destination?: string; createdAt?: Date; key?: string } = {},
) {
  const destination = data.destination ?? `direto-${Math.random().toString(36).slice(2)}@x.com`;
  return prisma.reportDelivery.create({
    data: {
      organizationId: c.org.id,
      workOrderId: os.id,
      reportId: os.reportId,
      channel: "EMAIL",
      destination,
      status: data.status ?? "PENDING",
      idempotencyKey:
        data.key ??
        `${deliveryKeyBase({ workOrderId: os.id, reportId: os.reportId, channel: "EMAIL", destination })}#1`,
      requestedById: c.owner.id,
      requestedByName: "Dona Ana",
      ...(data.createdAt ? { createdAt: data.createdAt } : {}),
    },
  });
}

// ------------------------------------------------------------------ regra pura
describe("chave de idempotência (regra pura)", () => {
  const base = "os1:rep1:EMAIL:cliente@exemplo.com";
  const row = (n: number, status: string) => ({ idempotencyKey: `${base}#${n}`, status });

  it("primeiro pedido cria #1; pedido igual com envio pendente, enviando ou enviado reaproveita", () => {
    expect(deliveryRequestPlan(base, [], false)).toEqual({
      action: "create",
      idempotencyKey: `${base}#1`,
    });
    for (const status of ["PENDING", "SENDING", "SENT"]) {
      const plan = deliveryRequestPlan(base, [row(1, status)], false);
      expect(plan).toEqual({ action: "reuse", existing: row(1, status) });
    }
  });

  it("reenvio cria o próximo só depois de enviado; o anterior que falhou libera sem reenvio", () => {
    expect(deliveryRequestPlan(base, [row(1, "SENT")], true)).toEqual({
      action: "create",
      idempotencyKey: `${base}#2`,
    });
    // Reenvio com o anterior ainda na fila: é clique duplo no "Reenviar", não cria outro.
    expect(deliveryRequestPlan(base, [row(1, "SENT"), row(2, "PENDING")], true).action).toBe(
      "reuse",
    );
    expect(deliveryRequestPlan(base, [row(1, "FAILED")], false)).toEqual({
      action: "create",
      idempotencyKey: `${base}#2`,
    });
    // Vale o mais recente (maior sufixo), em qualquer ordem; #10 vem depois do #9.
    expect(
      deliveryRequestPlan(base, [row(10, "SENT"), row(9, "FAILED"), row(2, "SENT")], true),
    ).toEqual({ action: "create", idempotencyKey: `${base}#11` });
  });

  it("chave em minúsculas; erro guardado sem dado pessoal", () => {
    expect(
      deliveryKeyBase({
        workOrderId: "a",
        reportId: "b",
        channel: "EMAIL",
        destination: "X@Y.com",
      }),
    ).toBe("a:b:EMAIL:x@y.com");
    expect(shortDeliveryError(new Error("Resend respondeu 503"))).toBe("Resend respondeu 503");
    expect(shortDeliveryError(new TypeError("falhou para mariana@exemplo.com"))).toBe("TypeError");
    expect(shortDeliveryError("texto")).toBe("Erro");
  });

  it("falha permanente: 4xx do Resend (menos 429) e PermanentDeliveryError; o resto tenta de novo", () => {
    for (const status of [400, 401, 403, 422]) {
      expect(isPermanentDeliveryError(new Error(`Resend respondeu ${status}`))).toBe(true);
    }
    expect(isPermanentDeliveryError(new PermanentDeliveryError("PDF sumiu"))).toBe(true);
    for (const err of [
      new Error("Resend respondeu 429"),
      new Error("Resend respondeu 500"),
      new Error("Resend respondeu 503"),
      new TypeError("fetch failed"),
      new Error("Resend respondeu 4222"),
      "texto",
    ]) {
      expect(isPermanentDeliveryError(err)).toBe(false);
    }
  });
});

// ------------------------------------------------------------------ quem envia
describe("quem envia o PDF", () => {
  it("técnico e financeiro: 403; gestor e dono: 202 (e o detalhe mostra o botão só para a gestão)", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const byTech = await send(c.cookies.tech, os.id);
    expect(byTech.statusCode).toBe(403);
    expect((await send(c.cookies.finance, os.id)).statusCode).toBe(403);
    const techView = (await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).json();
    expect(techView.permissions.canSendReport).toBe(false);
    const ownerView = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(ownerView.permissions.canSendReport).toBe(true);

    const byManager = await send(c.cookies.manager, os.id, { to: "Gestor@Cliente.com" });
    expect(byManager.statusCode).toBe(202);
    expect(byManager.json()).toMatchObject({
      status: "PENDING",
      channel: "EMAIL",
      destination: "gestor@cliente.com",
      deduplicated: false,
    });
    const byOwner = await send(c.cookies.owner, os.id, { to: "dono@cliente.com" });
    expect(byOwner.statusCode).toBe(202);
    await drain();
    expect(await prisma.reportDelivery.count({ where: { workOrderId: os.id } })).toBe(2);

    // Depois dos envios, o técnico não vê eventos de envio nem e-mail de ninguém no detalhe.
    const techRes = await call(c.cookies.tech, "GET", `/work-orders/${os.id}`);
    const techTypes = techRes.json().events.map((e: { type: string }) => e.type);
    expect(techTypes).not.toContain("REPORT_SENT");
    expect(techTypes).not.toContain("REPORT_SEND_FAILED");
    expect(techRes.body).not.toContain("gestor@cliente.com");
    expect(techRes.body).not.toContain("dono@cliente.com");
    // A gestão continua vendo os eventos de envio.
    const ownerTypes = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`))
      .json()
      .events.map((e: { type: string }) => e.type);
    expect(ownerTypes).toContain("REPORT_SENT");
  });

  it("técnico não vê o motivo de uma falha de envio", async () => {
    const c = await company();
    const os = await completedOrder(c);
    await prisma.workOrderEvent.create({
      data: {
        organizationId: c.org.id,
        workOrderId: os.id,
        userName: "Sistema",
        type: "REPORT_SEND_FAILED",
        toValue: "falha@cliente.com",
        note: "Caixa cheia em falha@cliente.com",
      },
    });
    const techRes = await call(c.cookies.tech, "GET", `/work-orders/${os.id}`);
    expect(techRes.body).not.toContain("falha@cliente.com");
    const ownerRes = await call(c.cookies.owner, "GET", `/work-orders/${os.id}`);
    expect(ownerRes.body).toContain("falha@cliente.com");
  });

  it("plano Básico: o dono envia", async () => {
    const c = await company("Técnico Autônomo", "BASIC");
    const os = await completedOrder(c);
    const res = await send(c.cookies.owner, os.id);
    expect(res.statusCode).toBe(202);
    await drain();
    expect(
      (await prisma.reportDelivery.findUniqueOrThrow({ where: { id: res.json().id } })).status,
    ).toBe("SENT");
  });

  it("WhatsApp e Ambos: 422 CHANNEL_UNAVAILABLE; canal inválido: 400", async () => {
    const c = await company();
    const os = await completedOrder(c);
    for (const channel of ["WHATSAPP", "BOTH"]) {
      const res = await send(c.cookies.owner, os.id, { channel });
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toMatchObject({
        code: "CHANNEL_UNAVAILABLE",
        message: "WhatsApp em breve.",
      });
    }
    expect((await send(c.cookies.owner, os.id, { channel: "SMS" })).statusCode).toBe(400);
    expect(await prisma.reportDelivery.count({ where: { workOrderId: os.id } })).toBe(0);
  });
});

// ------------------------------------------------------------------ envio
describe("envio pela fila", () => {
  it("anexa o PDF, cópia para quem pediu, resposta para a empresa; histórico e sino", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const before = mailer.sent.length;
    const res = await send(c.cookies.owner, os.id, {
      to: "Mariana@Exemplo.com",
      message: "Olá, Mariana! <b>Segue</b> o relatório.",
      copyToMe: true,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ destination: "mariana@exemplo.com", copyTo: c.owner.email });
    await drain();
    expect(mailer.sent.length).toBe(before + 1);
    const mail = mailer.sent.at(-1)!;
    expect(mail.to).toBe("mariana@exemplo.com");
    expect(mail.cc).toEqual([c.owner.email]);
    expect(mail.replyTo).toBe("contato@climatiza.exemplo");
    expect(mail.subject).toContain(os.code);
    expect(mail.html).toContain("&lt;b&gt;Segue&lt;/b&gt;");
    expect(mail.text).toContain("Mensagem de Climatiza Bem Serviços Ltda:");
    // Primeira versão: sem sufixo (o mesmo nome do download).
    expect(mail.attachments?.[0]?.filename).toBe(`Relatorio-${os.code}.pdf`);
    expect(createHash("sha256").update(mail.attachments![0]!.content).digest("hex")).toBe(
      os.sha256,
    );

    const delivery = await call(
      c.cookies.owner,
      "GET",
      `/work-orders/${os.id}/reports/deliveries/${res.json().id}`,
    );
    expect(delivery.statusCode).toBe(200);
    expect(delivery.json()).toMatchObject({
      status: "SENT",
      attempts: 1,
      lastError: null,
      reportVersion: 1,
      requestedByName: "Dona Ana",
    });
    expect(delivery.json().sentAt).not.toBeNull();
    expect(delivery.json()).not.toHaveProperty("idempotencyKey");

    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    const sent = detail.events.filter((e: { type: string }) => e.type === "REPORT_SENT");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      fromValue: "EMAIL",
      toValue: "mariana@exemplo.com",
      userName: "Dona Ana",
      note: `cópia para ${c.owner.email}`,
    });
    // Sino: a gestão e o técnico da OS recebem "OS enviada".
    const notices = await prisma.notification.count({
      where: { workOrderId: os.id, type: "WORK_ORDER_SENT" },
    });
    expect(notices).toBeGreaterThanOrEqual(3);
  });

  it("clique duplo: devolve o mesmo envio (deduplicated, 200) e sai 1 e-mail só", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const before = mailer.sent.length;
    const [a, b] = await Promise.all([send(c.cookies.owner, os.id), send(c.cookies.owner, os.id)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 202]);
    expect(a.json().id).toBe(b.json().id);
    expect([a.json().deduplicated, b.json().deduplicated].sort()).toEqual([false, true]);
    await drain();
    // Depois de enviado, o mesmo pedido continua deduplicado (não manda de novo).
    const again = await send(c.cookies.owner, os.id);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id: a.json().id, status: "SENT", deduplicated: true });
    await drain();
    expect(mailer.sent.length).toBe(before + 1);
  });

  it("reenvio intencional (resend: true) cria um segundo envio", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const first = await send(c.cookies.owner, os.id);
    await drain();
    const before = mailer.sent.length;
    const second = await send(c.cookies.owner, os.id, { resend: true });
    expect(second.statusCode).toBe(202);
    expect(second.json().id).not.toBe(first.json().id);
    await drain();
    expect(mailer.sent.length).toBe(before + 1);
    const keys = (
      await prisma.reportDelivery.findMany({
        where: { workOrderId: os.id },
        orderBy: { createdAt: "asc" },
      })
    ).map((d) => d.idempotencyKey.split("#")[1]);
    expect(keys).toEqual(["1", "2"]);
  });

  it("e-mail fora do ar: 3 tentativas, depois FAILED com evento; pedido novo cria outro", async () => {
    const c = await company();
    const os = await completedOrder(c);
    mailer.failing = true;
    mailer.attempts = 0;
    let id: string;
    try {
      const res = await send(c.cookies.owner, os.id);
      expect(res.statusCode).toBe(202);
      id = res.json().id;
      await drain();
    } finally {
      mailer.failing = false;
    }
    expect(mailer.attempts).toBe(3);
    const failed = await prisma.reportDelivery.findUniqueOrThrow({ where: { id } });
    expect(failed).toMatchObject({
      status: "FAILED",
      attempts: 3,
      lastError: "Resend respondeu 500",
      sentAt: null,
    });
    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    const types = detail.events.map((e: { type: string }) => e.type);
    expect(types).toContain("REPORT_SEND_FAILED");
    expect(types).not.toContain("REPORT_SENT");
    expect(detail.events.at(-1)).toMatchObject({
      type: "REPORT_SEND_FAILED",
      toValue: "cliente@exemplo.com",
      note: "Resend respondeu 500",
    });
    // Sino: só a gestão (dono e gestor) recebe o aviso vermelho, com destino e motivo curto;
    // o técnico da OS não recebe.
    const failNotices = await prisma.notification.findMany({
      where: { workOrderId: os.id, type: "WORK_ORDER_SEND_FAILED" },
      select: { userId: true, level: true, title: true, message: true, organizationId: true },
    });
    expect(failNotices.map((n) => n.userId).sort()).toEqual([c.owner.id, c.manager.id].sort());
    for (const notice of failNotices) {
      expect(notice).toMatchObject({ level: "ERROR", organizationId: c.org.id });
      expect(notice.title).toBe(`Falha ao enviar a ${os.code}`);
      expect(notice.message).toContain("cliente@exemplo.com");
      expect(notice.message).toContain("Resend respondeu 500");
    }
    // Aparece no sino do dono (GET /notifications), com o link da OS.
    const bell = (await call(c.cookies.owner, "GET", "/notifications")).json();
    expect(
      bell.items.find((n: { type: string }) => n.type === "WORK_ORDER_SEND_FAILED"),
    ).toMatchObject({ level: "ERROR", workOrderId: os.id });
    // O anterior falhou: o mesmo pedido cria outro, sem precisar de resend.
    const retry = await send(c.cookies.owner, os.id);
    expect(retry.statusCode).toBe(202);
    expect(retry.json().id).not.toBe(id);
    await drain();
    expect(
      (await prisma.reportDelivery.findUniqueOrThrow({ where: { id: retry.json().id } })).status,
    ).toBe("SENT");
  });

  it("falha passageira: a segunda tentativa envia", async () => {
    const c = await company();
    const os = await completedOrder(c);
    let calls = 0;
    const original = mailer.send.bind(mailer);
    mailer.send = async (message) => {
      calls += 1;
      if (calls === 1) throw new Error("Resend respondeu 502");
      return original(message);
    };
    try {
      const res = await send(c.cookies.owner, os.id);
      await drain();
      const row = await prisma.reportDelivery.findUniqueOrThrow({ where: { id: res.json().id } });
      expect(row).toMatchObject({ status: "SENT", attempts: 2 });
    } finally {
      mailer.send = original;
    }
  });

  it("PDF substituído antes do envio: FAILED na hora, com erro claro e sem e-mail", async () => {
    const c = await company();
    const os = await completedOrder(c);
    await prisma.workOrderReport.update({
      where: { id: os.reportId },
      data: { supersededAt: new Date() },
    });
    const before = mailer.attempts;
    const row = await insertDelivery(c, os);
    await drain();
    const after = await prisma.reportDelivery.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe("FAILED");
    expect(after.attempts).toBe(1);
    expect(after.lastError).toContain("substituído");
    expect(mailer.attempts).toBe(before);
  });

  it("ordem de chegada: envia um por vez, do mais antigo para o mais novo", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const t = Date.now() - 60_000;
    // Gravados fora de ordem; a fila segue o createdAt.
    await insertDelivery(c, os, { destination: "terceiro@x.com", createdAt: new Date(t + 2000) });
    await insertDelivery(c, os, { destination: "primeiro@x.com", createdAt: new Date(t) });
    await insertDelivery(c, os, { destination: "segundo@x.com", createdAt: new Date(t + 1000) });
    const before = mailer.sent.length;
    await drain();
    expect(mailer.sent.slice(before).map((m) => m.to)).toEqual([
      "primeiro@x.com",
      "segundo@x.com",
      "terceiro@x.com",
    ]);
  });
});

// ------------------------------------------------------------------ reinício
describe("reinício do servidor", () => {
  it("envios PENDING e SENDING gravados saem uma vez só ao subir de novo", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const pending = await insertDelivery(c, os, { destination: "pendente@x.com" });
    const sending = await insertDelivery(c, os, {
      destination: "enviando@x.com",
      status: "SENDING",
    });
    const before = mailer.sent.length;
    // Novo "servidor" com o mesmo banco e o mesmo armazenamento (o PDF continua lá).
    const secondMailer = new MemoryMailer();
    const second = await testApp({}, prisma, secondMailer, storage);
    try {
      await second.app.ready();
      await drain(second.app);
      expect(secondMailer.sent.map((m) => m.to).sort()).toEqual([
        "enviando@x.com",
        "pendente@x.com",
      ]);
      for (const id of [pending.id, sending.id]) {
        expect((await prisma.reportDelivery.findUniqueOrThrow({ where: { id } })).status).toBe(
          "SENT",
        );
      }
      // Subir de novo não manda outra vez.
      const third = await testApp({}, prisma, secondMailer, storage);
      await third.app.ready();
      await drain(third.app);
      await third.app.close();
      expect(secondMailer.sent).toHaveLength(2);
      expect(mailer.sent.length).toBe(before);
    } finally {
      await second.app.close();
    }
  });
});

// ------------------------------------------------------------------ limites
describe("limites de envio", () => {
  it("10 por OS em 24 h (somando as versões do PDF); o pedido repetido (deduplicado) não conta; o que falhou depois de tentar conta", async () => {
    const c = await company();
    const os = await completedOrder(c);
    expect(SEND_LIMITS.perWorkOrderPerDay).toBe(10);
    // 4 envios de uma versão ANTIGA do PDF (mesma OS) contam no limite da OS.
    const oldVersion = await prisma.workOrderReport.create({
      data: {
        organizationId: c.org.id,
        workOrderId: os.id,
        version: 0, // anterior à versão atual (1)
        status: "READY",
        template: "CLASSIC",
        verifyCode: `OLDV${Math.random().toString(36).slice(2, 10)}`,
        supersededAt: new Date(),
      },
    });
    await prisma.reportDelivery.createMany({
      data: Array.from({ length: 4 }, (_, i) => ({
        organizationId: c.org.id,
        workOrderId: os.id,
        reportId: oldVersion.id,
        channel: "EMAIL",
        destination: `antigo-${i}@x.com`,
        status: "SENT",
        attempts: 1,
        idempotencyKey: `${os.id}:${oldVersion.id}:EMAIL:antigo-${i}@x.com#1`,
        requestedByName: "Dona Ana",
      })),
    });
    for (let i = 4; i < SEND_LIMITS.perWorkOrderPerDay; i++) {
      const res = await send(c.cookies.owner, os.id, { resend: true });
      expect(res.statusCode).toBe(202);
      await drain();
    }
    const overLimit = await send(c.cookies.owner, os.id, { to: "outro@exemplo.com" });
    expect(overLimit.statusCode).toBe(429);
    expect(overLimit.json().error.code).toBe("SEND_LIMIT");
    // Repetir o último pedido devolve o envio existente (não é envio novo).
    const repeated = await send(c.cookies.owner, os.id);
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().deduplicated).toBe(true);
    // Envio que FALHOU depois de tentar (attempts > 0) continua contando: sem isso, um
    // e-mail recusado poderia ser pedido de novo sem limite.
    const last = await prisma.reportDelivery.findFirstOrThrow({
      where: { workOrderId: os.id },
      orderBy: { createdAt: "desc" },
    });
    expect(last.attempts).toBe(1);
    await prisma.reportDelivery.update({ where: { id: last.id }, data: { status: "FAILED" } });
    const stillLimited = await send(c.cookies.owner, os.id, { to: "outro@exemplo.com" });
    expect(stillLimited.statusCode).toBe(429);
    expect(stillLimited.json().error.code).toBe("SEND_LIMIT");
    // Só o FAILED que nem chegou a ser tentado (attempts 0) libera a vaga.
    await prisma.reportDelivery.update({ where: { id: last.id }, data: { attempts: 0 } });
    const freed = await send(c.cookies.owner, os.id, { to: "outro@exemplo.com" });
    expect(freed.statusCode).toBe(202);
    await drain();
  });

  it("100 por empresa em 24 h (FAILED tentado conta; FAILED sem tentativa não)", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const other = await completedOrder(c);
    await prisma.reportDelivery.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({
        organizationId: c.org.id,
        workOrderId: os.id,
        reportId: os.reportId,
        channel: "EMAIL",
        destination: `lote-${i}@x.com`,
        // Metade enviada e metade que falhou depois de tentar: todos contam.
        status: i % 2 === 0 ? "SENT" : "FAILED",
        attempts: i % 2 === 0 ? 1 : 3,
        idempotencyKey: `${os.id}:${os.reportId}:EMAIL:lote-${i}@x.com#1`,
        requestedByName: "Dona Ana",
      })),
    });
    const res = await send(c.cookies.owner, other.id);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.message).toContain("empresa");
    // Um FAILED sem nenhuma tentativa não conta: libera 1 vaga.
    const one = await prisma.reportDelivery.findFirstOrThrow({
      where: { workOrderId: os.id, status: "FAILED" },
    });
    await prisma.reportDelivery.update({ where: { id: one.id }, data: { attempts: 0 } });
    const freed = await send(c.cookies.owner, other.id);
    expect(freed.statusCode).toBe(202);
    await drain();
  });

  it("OS não concluída, PDF que falhou e e-mail inválido não entram na fila", async () => {
    const c = await company();
    const open = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Sem concluir",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    });
    const notDone = await send(c.cookies.owner, open.json().id);
    expect(notDone.statusCode).toBe(409);
    expect(notDone.json().error.code).toBe("WORK_ORDER_NOT_COMPLETED");
    const os = await completedOrder(c);
    expect((await send(c.cookies.owner, os.id, { to: "não-é-email" })).statusCode).toBe(400);
    await prisma.workOrderReport.update({ where: { id: os.reportId }, data: { status: "FAILED" } });
    const notReady = await send(c.cookies.owner, os.id);
    expect(notReady.statusCode).toBe(409);
    expect(notReady.json().error.code).toBe("REPORT_NOT_READY");
  });
});

// ------------------------------------------------------------------ consulta
describe("lista e acompanhamento dos envios", () => {
  it("mais novo primeiro, com a versão do PDF; técnico não; outra empresa não", async () => {
    const a = await company();
    const b = await company("Outra Empresa");
    const os = await completedOrder(a);
    const first = (await send(a.cookies.owner, os.id, { to: "um@x.com" })).json();
    await drain();
    const second = (await send(a.cookies.manager, os.id, { to: "dois@x.com" })).json();
    await drain();

    // O técnico não vê o histórico de envios ao cliente.
    const techList = await call(a.cookies.tech, "GET", `/work-orders/${os.id}/reports/deliveries`);
    expect(techList.statusCode).toBe(403);
    expect(techList.json().error.message).toBe("O PDF da OS fica com a gestão.");
    expect(
      (await call(a.cookies.tech, "GET", `/work-orders/${os.id}/reports/deliveries/${first.id}`))
        .statusCode,
    ).toBe(403);
    const list = await call(a.cookies.manager, "GET", `/work-orders/${os.id}/reports/deliveries`);
    expect(list.statusCode).toBe(200);
    const data = list.json().data;
    expect(data.map((d: { id: string }) => d.id)).toEqual([second.id, first.id]);
    expect(data[0]).toMatchObject({
      destination: "dois@x.com",
      status: "SENT",
      reportVersion: 1,
      requestedByName: "Gestor Gil",
    });
    expect(data[0].reportVerifyCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    // Outra empresa: a OS "não existe"; nem pela OS dela o envio aparece.
    const otherOs = await completedOrder(b);
    for (const url of [
      `/work-orders/${os.id}/reports/deliveries`,
      `/work-orders/${os.id}/reports/deliveries/${first.id}`,
      `/work-orders/${otherOs.id}/reports/deliveries/${first.id}`,
    ]) {
      expect((await call(b.cookies.owner, "GET", url)).statusCode).toBe(404);
    }
    const bList = (
      await call(b.cookies.owner, "GET", `/work-orders/${otherOs.id}/reports/deliveries`)
    ).json();
    expect(bList.data).toEqual([]);
    // Técnico (de outra OS ou não): 403 antes mesmo de olhar a OS.
    const otherTech = await createTestUser(prisma, a.org.id, { role: "TECHNICIAN" });
    await prisma.technician.create({
      data: { organizationId: a.org.id, name: "Outro", userId: otherTech.id },
    });
    const cookie = (await loginAs(app, otherTech.email)).cookie;
    expect((await call(cookie, "GET", `/work-orders/${os.id}/reports/deliveries`)).statusCode).toBe(
      403,
    );
    // Financeiro consulta.
    expect(
      (await call(a.cookies.finance, "GET", `/work-orders/${os.id}/reports/deliveries`)).statusCode,
    ).toBe(200);
  });

  it("sem a mensagem livre; a cópia (e-mail de quem pediu) só aparece para a gestão", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const res = await send(c.cookies.owner, os.id, {
      to: "cliente-lista@x.com",
      message: "Mensagem particular para a cliente",
      copyToMe: true,
    });
    expect(res.statusCode).toBe(202);
    const id = res.json().id as string;
    await drain();
    const list = `/work-orders/${os.id}/reports/deliveries`;
    const one = `${list}/${id}`;
    // Gestão (dono e gestor): vê a cópia; a mensagem não sai em nenhum caso.
    for (const cookie of [c.cookies.owner, c.cookies.manager]) {
      const row = (await call(cookie, "GET", list)).json().data[0];
      expect(row).toMatchObject({ id, copyTo: c.owner.email });
      expect(row).not.toHaveProperty("message");
      const detail = (await call(cookie, "GET", one)).json();
      expect(detail.copyTo).toBe(c.owner.email);
      expect(detail).not.toHaveProperty("message");
    }
    // Financeiro lê o envio, mas sem a cópia e sem a mensagem (técnico nem lê: 403).
    for (const cookie of [c.cookies.finance]) {
      const listRes = await call(cookie, "GET", list);
      expect(listRes.statusCode).toBe(200);
      const row = listRes.json().data[0];
      expect(row).toMatchObject({ id, destination: "cliente-lista@x.com", copyTo: null });
      expect(row).not.toHaveProperty("message");
      const detailRes = await call(cookie, "GET", one);
      expect(detailRes.statusCode).toBe(200);
      expect(detailRes.json()).toMatchObject({ id, copyTo: null });
      expect(detailRes.json()).not.toHaveProperty("message");
      expect(detailRes.body).not.toContain("Mensagem particular");
      expect(detailRes.body).not.toContain(c.owner.email);
    }
  });
});

// ------------------------------------------------------------------ recusa e anexo v2
describe("recusa do Resend e nome do anexo", () => {
  it("422 do Resend: FAILED na hora, 1 tentativa só, com evento no histórico", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const original = mailer.send.bind(mailer);
    let calls = 0;
    mailer.send = async () => {
      calls += 1;
      throw new Error("Resend respondeu 422");
    };
    let id: string;
    try {
      const res = await send(c.cookies.owner, os.id);
      expect(res.statusCode).toBe(202);
      id = res.json().id;
      await drain();
    } finally {
      mailer.send = original;
    }
    expect(calls).toBe(1);
    expect(await prisma.reportDelivery.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "FAILED",
      attempts: 1,
      lastError: "Resend respondeu 422",
      nextAttemptAt: null,
      sentAt: null,
    });
    const events = await prisma.workOrderEvent.findMany({
      where: { workOrderId: os.id, type: "REPORT_SEND_FAILED" },
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.note).toBe("Resend respondeu 422");
  });

  it("429 do Resend (limite por minuto) não é permanente: tenta de novo e envia", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const original = mailer.send.bind(mailer);
    let calls = 0;
    mailer.send = async (message) => {
      calls += 1;
      if (calls === 1) throw new Error("Resend respondeu 429");
      return original(message);
    };
    try {
      const res = await send(c.cookies.owner, os.id);
      await drain();
      const row = await prisma.reportDelivery.findUniqueOrThrow({ where: { id: res.json().id } });
      expect(row).toMatchObject({ status: "SENT", attempts: 2 });
    } finally {
      mailer.send = original;
    }
    expect(calls).toBe(2);
  });

  it("versão 2 do PDF: o anexo tem o mesmo nome do download (-v2)", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const reopen = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "Faltou foto do depois",
    });
    expect(reopen.statusCode).toBe(200);
    const done = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, {
      status: "COMPLETED",
    });
    expect(done.statusCode).toBe(200);
    const v2 = await prisma.workOrderReport.findFirstOrThrow({
      where: { workOrderId: os.id, version: 2, status: "READY" },
    });
    const before = mailer.sent.length;
    expect((await send(c.cookies.owner, os.id)).statusCode).toBe(202);
    await drain();
    expect(mailer.sent.length).toBe(before + 1);
    const attachment = mailer.sent.at(-1)!.attachments![0]!;
    expect(attachment.filename).toBe(`Relatorio-${os.code}-v2.pdf`);
    expect(createHash("sha256").update(attachment.content).digest("hex")).toBe(v2.sha256);
    const download = await call(
      c.cookies.owner,
      "GET",
      `/work-orders/${os.id}/reports/${v2.id}/pdf?download=1`,
    );
    expect(download.headers["content-disposition"]).toBe(
      `attachment; filename="${attachment.filename}"`,
    );
  });
});

// ------------------------------------------------------------------ envio preso em SENDING
/** Logger de teste: guarda as mensagens de erro e de aviso. */
function testLogger() {
  const errors: string[] = [];
  const warns: string[] = [];
  const log = {
    info: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    warn: vi.fn((_obj: unknown, msg: string) => warns.push(msg)),
    error: vi.fn((_obj: unknown, msg: string) => errors.push(msg)),
  };
  return { log: log as unknown as FastifyBaseLogger, errors, warns };
}

/**
 * Prisma "com defeito": as chamadas de reportDelivery escolhidas lançam erro (simula banco
 * ocupado ao gravar o resultado). O resto vai para o banco de verdade.
 */
function brokenPrisma(
  base: PrismaClient,
  breaks: { method: "update" | "updateMany"; when: (args: { data?: object }) => boolean }[],
) {
  const pending = [...breaks];
  const delegate = new Proxy(base.reportDelivery, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      return (args: { data?: object }) => {
        const index = pending.findIndex((b) => b.method === prop && b.when(args));
        if (index >= 0) {
          pending.splice(index, 1);
          return Promise.reject(new Error("banco ocupado"));
        }
        return (value as (a: unknown) => unknown).call(target, args);
      };
    },
  });
  return new Proxy(base, {
    get(target, prop) {
      if (prop === "reportDelivery") return delegate;
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as () => unknown).bind(target) : value;
    },
  }) as PrismaClient;
}

describe("envio preso em SENDING", () => {
  it("gravar a falha deu erro: volta para PENDING com nova tentativa e depois envia", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const row = await insertDelivery(c, os, { destination: "preso-1@x.com" });
    const { log, errors } = testLogger();
    const sent: string[] = [];
    let calls = 0;
    const queue = new ReportDeliveryQueue(
      // A gravação da falha (update para PENDING com nova tentativa) quebra uma vez.
      brokenPrisma(prisma, [{ method: "update", when: (a) => "lastError" in (a.data ?? {}) }]),
      log,
      async (delivery: QueuedDelivery) => {
        calls += 1;
        if (calls === 1) throw new Error("Resend respondeu 500");
        sent.push(delivery.destination);
      },
      { retryDelaysMs: [5, 10] },
    );
    queue.wake();
    await queue.drain();
    await queue.stop();
    expect(sent).toEqual(["preso-1@x.com"]);
    expect(await prisma.reportDelivery.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "SENT",
      attempts: 2,
    });
    expect(errors).toContain("Falha ao gravar o resultado do envio do PDF; voltou para a fila");
  });

  it("nem a volta para a fila gravou: a validade do SENDING devolve o envio e ele sai", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const row = await insertDelivery(c, os, { destination: "preso-2@x.com" });
    const { log, errors, warns } = testLogger();
    const sent: string[] = [];
    let calls = 0;
    const queue = new ReportDeliveryQueue(
      brokenPrisma(prisma, [
        { method: "update", when: (a) => "lastError" in (a.data ?? {}) },
        { method: "updateMany", when: (a) => "lastError" in (a.data ?? {}) },
      ]),
      log,
      async (delivery: QueuedDelivery) => {
        calls += 1;
        if (calls === 1) throw new Error("Resend respondeu 500");
        sent.push(delivery.destination);
      },
      { retryDelaysMs: [5, 10], sendingLeaseMs: 30 },
    );
    queue.wake();
    await queue.drain();
    await queue.stop();
    expect(sent).toEqual(["preso-2@x.com"]);
    expect(await prisma.reportDelivery.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "SENT",
      attempts: 2,
    });
    expect(errors).toContain(
      "Envio do PDF ficou em SENDING; volta para a fila quando vencer a validade",
    );
    expect(warns).toContain("Envios do PDF presos em SENDING voltaram para a fila");
  });

  it("validade: SENDING recente fica; SENDING antigo (updatedAt vencido) volta para PENDING", async () => {
    const c = await company();
    const os = await completedOrder(c);
    const row = await insertDelivery(c, os, { destination: "preso-3@x.com", status: "SENDING" });
    const { log } = testLogger();
    const sent: string[] = [];
    const queue = new ReportDeliveryQueue(
      prisma,
      log,
      async (delivery) => {
        sent.push(delivery.destination);
      },
      { retryDelaysMs: [5, 10], sendingLeaseMs: 10 * 60_000 },
    );
    // Recente (acabou de ser gravado): dentro da validade de 10 min, não mexe.
    expect(await queue.releaseStaleSending()).toBe(0);
    expect((await prisma.reportDelivery.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      "SENDING",
    );
    // 11 minutos parado em SENDING: volta para a fila e sai.
    await prisma.reportDelivery.update({
      where: { id: row.id },
      data: { updatedAt: new Date(Date.now() - 11 * 60_000) },
    });
    expect(await queue.releaseStaleSending()).toBe(1);
    expect((await prisma.reportDelivery.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      "PENDING",
    );
    queue.wake();
    await queue.drain();
    await queue.stop();
    expect(sent).toEqual(["preso-3@x.com"]);
  });
});
