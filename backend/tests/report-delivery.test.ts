// Envio do PDF da OS pela GESTÃO, com fila persistida (Fase E, etapa 2):
// - quem envia (gestão sim; técnico e financeiro não);
// - clique duplo devolve o mesmo envio (deduplicated) e sai 1 e-mail; reenvio de propósito;
// - WhatsApp/Ambos ainda indisponíveis (422);
// - falha do e-mail: 3 tentativas e depois FAILED com evento no histórico;
// - reinício do servidor: PENDING/SENDING gravados saem uma vez só;
// - ordem de chegada (FIFO), limites diários, histórico, sino e isolamento entre empresas.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { MemoryMailer, type MailMessage } from "../src/modules/alerts/mailer.js";
import {
  deliveryKeyBase,
  deliveryRequestPlan,
  shortDeliveryError,
} from "../src/modules/reports/delivery-rules.js";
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
  const os = res.json() as { id: string; code: string };
  await approveQuote(c, os.id);
  for (const status of ["IN_PROGRESS", "COMPLETED"]) {
    const r = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status });
    if (r.statusCode !== 200) throw new Error(`${status}: ${r.statusCode} ${r.body}`);
  }
  const report = await prisma.workOrderReport.findFirstOrThrow({
    where: { workOrderId: os.id, status: "READY" },
  });
  return { ...os, reportId: report.id, sha256: report.sha256 };
}

/** Aprova o orçamento (etapa 4). Antes da etapa 4 a rota não existe e nada é preciso. */
async function approveQuote(c: Company, id: string) {
  const res = await call(c.cookies.owner, "POST", `/work-orders/${id}/quote/approve`);
  if (res.statusCode !== 200 && res.statusCode !== 404) {
    throw new Error(`aprovar orçamento: ${res.statusCode} ${res.body}`);
  }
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
  it("5 por OS em 24 h; o pedido repetido (deduplicado) não conta e o que falhou libera", async () => {
    const c = await company();
    const os = await completedOrder(c);
    for (let i = 0; i < 5; i++) {
      const res = await send(c.cookies.owner, os.id, { resend: true });
      expect(res.statusCode).toBe(202);
      await drain();
    }
    const sixth = await send(c.cookies.owner, os.id, { to: "outro@exemplo.com" });
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error.code).toBe("SEND_LIMIT");
    // Repetir o último pedido devolve o envio existente (não é envio novo).
    const repeated = await send(c.cookies.owner, os.id);
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().deduplicated).toBe(true);
    // Envio que falhou não conta.
    const last = await prisma.reportDelivery.findFirstOrThrow({
      where: { workOrderId: os.id },
      orderBy: { createdAt: "desc" },
    });
    await prisma.reportDelivery.update({ where: { id: last.id }, data: { status: "FAILED" } });
    const freed = await send(c.cookies.owner, os.id, { to: "outro@exemplo.com" });
    expect(freed.statusCode).toBe(202);
    await drain();
  });

  it("100 por empresa em 24 h", async () => {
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
        status: "SENT",
        idempotencyKey: `${os.id}:${os.reportId}:EMAIL:lote-${i}@x.com#1`,
        requestedByName: "Dona Ana",
      })),
    });
    const res = await send(c.cookies.owner, other.id);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.message).toContain("empresa");
  });

  it("OS não concluída, PDF que falhou e e-mail inválido não entram na fila", async () => {
    const c = await company();
    const open = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Sem concluir",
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
  it("mais novo primeiro, com a versão do PDF; técnico da OS lê; outra empresa não", async () => {
    const a = await company();
    const b = await company("Outra Empresa");
    const os = await completedOrder(a);
    const first = (await send(a.cookies.owner, os.id, { to: "um@x.com" })).json();
    await drain();
    const second = (await send(a.cookies.manager, os.id, { to: "dois@x.com" })).json();
    await drain();

    const list = await call(a.cookies.tech, "GET", `/work-orders/${os.id}/reports/deliveries`);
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
    // Técnico de outra OS da mesma empresa: 404.
    const otherTech = await createTestUser(prisma, a.org.id, { role: "TECHNICIAN" });
    await prisma.technician.create({
      data: { organizationId: a.org.id, name: "Outro", userId: otherTech.id },
    });
    const cookie = (await loginAs(app, otherTech.email)).cookie;
    expect((await call(cookie, "GET", `/work-orders/${os.id}/reports/deliveries`)).statusCode).toBe(
      404,
    );
    // Financeiro consulta.
    expect(
      (await call(a.cookies.finance, "GET", `/work-orders/${os.id}/reports/deliveries`)).statusCode,
    ).toBe(200);
  });
});
