// Orçamento antes da execução (Fase E, etapa 4) — e como ficou na Fase F:
// - Fase F: a "Nova OS" direta nasce APROVADA pela gestão (o caminho principal para orçar é o
//   cadastro de Orçamentos, ver quotes.test.ts). As OS gravadas em rascunho (DRAFT) na Fase E
//   continuam funcionando como antes; aqui elas são simuladas (draftOrder);
// - OS em rascunho (DRAFT): só a gestão mexe em itens e preços, e a OS não é agendada,
//   iniciada nem concluída (409 QUOTE_NOT_APPROVED). Atribuir técnico e cancelar continuam;
// - POST /work-orders/:id/quote/approve: só a gestão, exige 1 item e nenhum preço a definir,
//   grava data, quem aprovou e o evento QUOTE_APPROVED; aprovar de novo dá 409;
// - aprovado: técnico recebe 403 QUOTE_LOCKED nos itens; a gestão altera com motivo
//   (itemsChangeReason) e fica o evento QUOTE_AMENDED com o total antes/depois;
// - OS antiga (NONE) segue sem aprovação; reabrir mantém o orçamento aprovado;
// - o PDF mostra "Orçamento aprovado em dd/mm/aaaa";
// - corridas: edição de rascunho com aprovação no meio e aprovação com edição no meio dão
//   409 WORK_ORDER_CHANGED; o total do evento é o relido dentro da transação;
// - criar (já aprovado) só pela gestão (403 para os outros papéis).
import PDFDocument from "pdfkit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { MemoryMailer } from "../src/modules/alerts/mailer.js";
import { formatMoney } from "../src/modules/reports/report-data.js";
import {
  canApproveQuote,
  canEditItems,
  canTransition,
  itemsChangeNeedsReason,
} from "../src/modules/work-orders/work-order-rules.js";
import { MemoryStorage } from "../src/modules/storage/file-storage.js";
import { createWorkOrderSchema } from "../src/modules/work-orders/work-orders.schemas.js";
import { WorkOrdersService } from "../src/modules/work-orders/work-orders.service.js";
import { permissionsFor } from "../src/shared/permissions.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app, prisma } = await testApp(
    { LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000", APP_URL: "https://app.exemplo.com" },
    undefined,
    new MemoryMailer(),
    new MemoryStorage(),
  ));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Method = "GET" | "POST" | "PATCH";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

/** Empresa com dono, gestor, financeiro, técnico com login, cliente e serviço de R$ 250,00. */
async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER", name: "Gestor Bruno" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Silva", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Mariana Lima" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Limpeza de split", basePriceCents: 25000 },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, plan, tech, customer, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

/**
 * OS em rascunho com o serviço como item (e o técnico, no plano Equipe).
 * Desde a Fase F a "Nova OS" direta já nasce aprovada; o rascunho DENTRO da OS só existe nas
 * OS criadas na Fase E. Para testar que elas continuam funcionando, a OS é criada pela API e
 * volta para o estado gravado pela Fase E (DRAFT, sem aprovação no histórico).
 * Com { approveQuote: true } fica como a API criou (aprovada).
 */
async function draftOrder(c: Company, body: Record<string, unknown> = {}) {
  const { approveQuote, items, ...rest } = body;
  // Rascunho vazio (Fase E permitia): cria com 1 item e apaga o item depois.
  const empty = Array.isArray(items) && items.length === 0;
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Ar-condicionado pingando",
    ...(c.plan === "TEAM" ? { technicianId: c.tech.id } : {}),
    items: items && !empty ? items : [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    ...rest,
  });
  if (res.statusCode !== 201) throw new Error(`criar OS: ${res.statusCode} ${res.body}`);
  const os = res.json();
  if (approveQuote) return os;
  if (empty) await prisma.workOrderItem.deleteMany({ where: { workOrderId: os.id } });
  await prisma.workOrder.update({
    where: { id: os.id },
    data: {
      quoteStatus: "DRAFT",
      quoteApprovedAt: null,
      quoteApprovedById: null,
      ...(empty ? { totalCents: 0 } : {}),
    },
  });
  await prisma.workOrderEvent.deleteMany({ where: { workOrderId: os.id, type: "QUOTE_APPROVED" } });
  // Lê de novo: as permissões da tela mudam com o rascunho.
  return (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
}

const approve = (cookie: string, id: string) =>
  call(cookie, "POST", `/work-orders/${id}/quote/approve`);
const setStatus = (cookie: string, id: string, status: string) =>
  call(cookie, "POST", `/work-orders/${id}/status`, { status });

async function eventsOf(id: string, type: string) {
  return prisma.workOrderEvent.findMany({ where: { workOrderId: id, type } });
}

/** Captura os textos escritos no PDF enquanto a função roda. */
async function pdfTexts(run: () => Promise<unknown>) {
  const texts: string[] = [];
  const original = PDFDocument.prototype.text;
  const spy = vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (
    this: PDFKit.PDFDocument,
    ...args: unknown[]
  ) {
    if (typeof args[0] === "string") texts.push(args[0]);
    return (original as (...a: unknown[]) => PDFKit.PDFDocument).apply(this, args);
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return texts.join("\n");
}

// ------------------------------------------------------------------ regras puras
describe("regras do orçamento (puras)", () => {
  it("só a gestão edita itens e aprova (e só em rascunho); motivo só depois de aprovado", () => {
    for (const role of ["OWNER", "ADMIN", "MANAGER"]) {
      expect(canEditItems(role)).toBe(true);
      expect(canApproveQuote(role, "DRAFT")).toBe(true);
      expect(canApproveQuote(role, "APPROVED")).toBe(false);
      expect(canApproveQuote(role, "NONE")).toBe(false);
    }
    for (const role of ["TECHNICIAN", "FINANCE"]) {
      expect(canEditItems(role)).toBe(false);
      expect(canApproveQuote(role, "DRAFT")).toBe(false);
    }
    expect(itemsChangeNeedsReason("APPROVED", true)).toBe(true);
    // Aprovada sem nenhum item: os primeiros itens entram sem motivo.
    expect(itemsChangeNeedsReason("APPROVED", false)).toBe(false);
    expect(itemsChangeNeedsReason("DRAFT", true)).toBe(false);
    expect(itemsChangeNeedsReason("NONE", true)).toBe(false);
  });

  it("rascunho bloqueia agendar, iniciar, aguardar e concluir; cancelar continua", () => {
    const gestao = { isTechnician: false, hasSchedule: true, quoteDraft: true };
    for (const target of ["SCHEDULED", "IN_PROGRESS", "COMPLETED"]) {
      expect(canTransition("OPEN", target, gestao), target).toBe(false);
    }
    expect(canTransition("IN_PROGRESS", "WAITING", gestao)).toBe(false);
    expect(canTransition("OPEN", "CANCELED", gestao)).toBe(true);
    expect(canTransition("OPEN", "IN_PROGRESS", { ...gestao, quoteDraft: false })).toBe(true);
  });
});

// ------------------------------------------------------------------ fluxo completo
describe("orçamento: fluxo completo", () => {
  it("rascunho -> gestão ajusta -> aprova -> agenda -> técnico executa -> PDF com a data", async () => {
    const c = await company();
    const os = await draftOrder(c);
    expect(os).toMatchObject({
      quoteStatus: "DRAFT",
      quoteApprovedAt: null,
      quoteApprovedBy: null,
    });
    expect(os.permissions).toMatchObject({
      canEditItems: true,
      canApproveQuote: true,
      itemsChangeNeedsReason: false,
    });
    // O técnico vê o rascunho, mas não mexe nos itens nem inicia.
    const techView = (await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).json();
    expect(techView.permissions).toMatchObject({
      canEditItems: false,
      canApproveQuote: false,
      transitions: [],
    });

    // Em rascunho a gestão ajusta à vontade, sem motivo e sem evento de aditivo.
    const adjusted = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: [
        { ...os.items[0], unitPriceCents: 20000 },
        { kind: "MATERIAL", description: "Dreno 1 m", quantity: 2, unitPriceCents: 1500 },
      ],
    });
    expect(adjusted.statusCode).toBe(200);
    expect(adjusted.json().totalCents).toBe(23000);
    expect(await eventsOf(os.id, "QUOTE_AMENDED")).toHaveLength(0);

    const approved = await approve(c.cookies.manager, os.id);
    expect(approved.statusCode).toBe(200);
    const body = approved.json();
    expect(body.quoteStatus).toBe("APPROVED");
    expect(body.quoteApprovedBy).toBe("Gestor Bruno");
    expect(Date.now() - new Date(body.quoteApprovedAt).getTime()).toBeLessThan(60_000);
    expect(body.permissions).toMatchObject({
      canApproveQuote: false,
      canEditItems: true,
      itemsChangeNeedsReason: true,
    });
    expect(body.events.at(-1)).toMatchObject({
      type: "QUOTE_APPROVED",
      toValue: formatMoney(23000),
    });

    // Agora agenda e o técnico executa.
    const scheduled = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-02-03",
    });
    expect(scheduled.json().status).toBe("SCHEDULED");
    expect((await setStatus(c.cookies.tech, os.id, "IN_PROGRESS")).statusCode).toBe(200);
    const pdf = await pdfTexts(async () => {
      expect((await setStatus(c.cookies.tech, os.id, "COMPLETED")).statusCode).toBe(200);
    });
    const report = await prisma.workOrderReport.findFirst({ where: { workOrderId: os.id } });
    expect(report?.status).toBe("READY");
    const approvedAt = await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } });
    const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(
      approvedAt.quoteApprovedAt!,
    );
    expect(pdf.toLowerCase()).toContain("orçamento aprovado em");
    expect(pdf).toContain(day);

    // Reabrir mantém o orçamento aprovado.
    const reopened = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "Cliente ligou: voltou a pingar",
    });
    expect(reopened.statusCode).toBe(200);
    expect(reopened.json()).toMatchObject({ status: "IN_PROGRESS", quoteStatus: "APPROVED" });
    expect(reopened.json().quoteApprovedBy).toBe("Gestor Bruno");
  });

  it("Nova OS nasce aprovada: grava a aprovação e o evento; sem item também nasce (total zero)", async () => {
    const c = await company();
    const os = await draftOrder(c, { approveQuote: true });
    expect(os).toMatchObject({ quoteStatus: "APPROVED", quoteApprovedBy: "Dona Ana" });
    expect(await eventsOf(os.id, "QUOTE_APPROVED")).toHaveLength(1);

    const empty = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Sem itens",
      items: [],
    });
    expect(empty.statusCode).toBe(201);
    expect(empty.json()).toMatchObject({ quoteStatus: "APPROVED", totalCents: 0, items: [] });
  });

  it("OS antiga (sem orçamento) continua concluindo e não tem o que aprovar", async () => {
    const c = await company();
    const os = await draftOrder(c);
    await prisma.workOrder.update({ where: { id: os.id }, data: { quoteStatus: "NONE" } });
    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.permissions).toMatchObject({
      canApproveQuote: false,
      itemsChangeNeedsReason: false,
    });
    const res = await approve(c.cookies.owner, os.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("QUOTE_NOT_DRAFT");
    // A gestão muda itens sem motivo.
    const edit = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], quantity: 2 }],
    });
    expect(edit.statusCode).toBe(200);
    expect(await eventsOf(os.id, "QUOTE_AMENDED")).toHaveLength(0);

    const pdf = await pdfTexts(async () => {
      for (const status of ["IN_PROGRESS", "COMPLETED"]) {
        expect((await setStatus(c.cookies.tech, os.id, status)).statusCode, status).toBe(200);
      }
    });
    expect(pdf.toLowerCase()).not.toContain("orçamento aprovado");
  });
});

// ------------------------------------------------------------------ rascunho
describe("orçamento em rascunho", () => {
  it("bloqueia agendar, iniciar e concluir (409 QUOTE_NOT_APPROVED)", async () => {
    const c = await company();
    const os = await draftOrder(c);
    const schedule = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: "2027-02-03",
    });
    expect(schedule.statusCode).toBe(409);
    expect(schedule.json().error.code).toBe("QUOTE_NOT_APPROVED");
    for (const [cookie, status] of [
      [c.cookies.owner, "SCHEDULED"],
      [c.cookies.owner, "IN_PROGRESS"],
      [c.cookies.tech, "IN_PROGRESS"],
      [c.cookies.owner, "COMPLETED"],
    ] as const) {
      const res = await setStatus(cookie, os.id, status);
      expect(res.statusCode, status).toBe(409);
      expect(res.json().error.code, status).toBe("QUOTE_NOT_APPROVED");
    }
    const still = await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } });
    expect(still).toMatchObject({ status: "OPEN", scheduledDate: null, quoteStatus: "DRAFT" });
  });

  it("atribuir técnico e cancelar continuam permitidos", async () => {
    const c = await company();
    const os = await draftOrder(c, { technicianId: undefined });
    const assign = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      technicianId: c.tech.id,
    });
    expect(assign.statusCode).toBe(200);
    expect(assign.json().technician).toMatchObject({ id: c.tech.id });
    const cancel = await setStatus(c.cookies.owner, os.id, "CANCELED");
    expect(cancel.statusCode).toBe(200);
    // Cancelada não aprova mais.
    const late = await approve(c.cookies.owner, os.id);
    expect(late.statusCode).toBe(409);
    expect(late.json().error.code).toBe("WORK_ORDER_LOCKED");
  });

  it("aprovar sem item ou com preço a definir dá 409; aprovar de novo dá 409", async () => {
    const c = await company();
    const empty = await draftOrder(c, { items: [] });
    const noItem = await approve(c.cookies.owner, empty.id);
    expect(noItem.statusCode).toBe(409);
    expect(noItem.json().error.code).toBe("QUOTE_EMPTY");

    const pending = await draftOrder(c);
    // Item com preço a definir (dado antigo, lançado antes do orçamento).
    await prisma.workOrderItem.updateMany({
      where: { workOrderId: pending.id },
      data: { pricePending: true, unitPriceCents: 0, totalCents: 0 },
    });
    const withPending = await approve(c.cookies.owner, pending.id);
    expect(withPending.statusCode).toBe(409);
    expect(withPending.json().error.code).toBe("PRICE_PENDING");
    expect(await eventsOf(pending.id, "QUOTE_APPROVED")).toHaveLength(0);

    const ok = await draftOrder(c);
    expect((await approve(c.cookies.owner, ok.id)).statusCode).toBe(200);
    const again = await approve(c.cookies.manager, ok.id);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("QUOTE_ALREADY_APPROVED");
  });

  it("dois cliques ao mesmo tempo aprovam uma vez só", async () => {
    const c = await company();
    const os = await draftOrder(c);
    const results = await Promise.all([
      approve(c.cookies.owner, os.id),
      approve(c.cookies.manager, os.id),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await eventsOf(os.id, "QUOTE_APPROVED")).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ aditivo
describe("orçamento aprovado: aditivo", () => {
  it("gestão altera itens só com motivo; grava QUOTE_AMENDED com total antes/depois", async () => {
    const c = await company();
    const os = await draftOrder(c, { approveQuote: true });
    const items = [
      os.items[0],
      { kind: "MATERIAL", description: "Capacitor 35 µF", quantity: 1, unitPriceCents: 4500 },
    ];

    const noReason = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, { items });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json().error.details.map((d: { path: string }) => d.path)).toContain(
      "itemsChangeReason",
    );
    const short = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items,
      itemsChangeReason: "ok",
    });
    expect(short.statusCode).toBe(400);
    const long = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items,
      itemsChangeReason: "x".repeat(501),
    });
    expect(long.statusCode).toBe(400);
    expect(
      await prisma.workOrderItem.count({ where: { workOrderId: os.id } }),
      "nada gravado sem motivo",
    ).toBe(1);

    const ok = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items,
      itemsChangeReason: "Capacitor queimado encontrado na visita",
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ totalCents: 29500, quoteStatus: "APPROVED" });
    const amended = await eventsOf(os.id, "QUOTE_AMENDED");
    expect(amended).toHaveLength(1);
    expect(amended[0]).toMatchObject({
      fromValue: formatMoney(25000),
      toValue: formatMoney(29500),
      note: "Capacitor queimado encontrado na visita",
    });

    // A tela manda a lista igual (formulário inteiro): não pede motivo nem grava aditivo.
    const same = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      title: "Ar-condicionado pingando muito",
      items: ok.json().items,
    });
    expect(same.statusCode).toBe(200);
    expect(await eventsOf(os.id, "QUOTE_AMENDED")).toHaveLength(1);
    // Nada mudou de verdade: 200 sem gravar nada.
    const noop = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: same.json().items,
    });
    expect(noop.statusCode).toBe(200);
  });

  it("vale também com a OS em andamento", async () => {
    const c = await company();
    const os = await draftOrder(c, { approveQuote: true });
    expect((await setStatus(c.cookies.tech, os.id, "IN_PROGRESS")).statusCode).toBe(200);
    const res = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], quantity: 2 }],
      itemsChangeReason: "Duas máquinas em vez de uma",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().totalCents).toBe(50000);
    expect(await eventsOf(os.id, "QUOTE_AMENDED")).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ permissões
describe("orçamento: permissões", () => {
  it("técnico recebe 403 em tudo: itens (rascunho e aprovado) e aprovação", async () => {
    const c = await company();
    const os = await draftOrder(c);
    const draftItems = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      items: os.items,
    });
    expect(draftItems.statusCode).toBe(403);
    expect(draftItems.json().error.code).toBe("ITEM_LOCKED");
    expect((await approve(c.cookies.tech, os.id)).statusCode).toBe(403);
    expect((await approve(c.cookies.finance, os.id)).statusCode).toBe(403);
    expect((await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } })).quoteStatus).toBe(
      "DRAFT",
    );

    expect((await approve(c.cookies.owner, os.id)).statusCode).toBe(200);
    for (const payload of [
      { items: os.items },
      { items: [{ ...os.items[0], quantity: 2 }], itemsChangeReason: "Mais uma máquina" },
      { items: [], itemsChangeReason: "Cliente desistiu" },
    ]) {
      const res = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, payload);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("QUOTE_LOCKED");
    }
    expect((await approve(c.cookies.tech, os.id)).statusCode).toBe(403);
    expect(await prisma.workOrderItem.count({ where: { workOrderId: os.id } })).toBe(1);
    expect(await eventsOf(os.id, "QUOTE_AMENDED")).toHaveLength(0);
  });

  it("plano Básico: o dono monta, aprova, altera com motivo e conclui", async () => {
    const c = await company("BASIC");
    const os = await draftOrder(c);
    expect(os.permissions).toMatchObject({ canEditItems: true, canApproveQuote: true });
    expect((await approve(c.cookies.owner, os.id)).statusCode).toBe(200);
    const amend = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], unitPriceCents: 30000 }],
      itemsChangeReason: "Peça mais cara",
    });
    expect(amend.statusCode).toBe(200);
    for (const status of ["IN_PROGRESS", "COMPLETED"]) {
      expect((await setStatus(c.cookies.owner, os.id, status)).statusCode, status).toBe(200);
    }
  });

  it("isolamento: outra empresa não aprova (404) e não vê a OS", async () => {
    const a = await company();
    const b = await company();
    const os = await draftOrder(a);
    const res = await approve(b.cookies.owner, os.id);
    expect(res.statusCode).toBe(404);
    const edit = await call(b.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [],
      itemsChangeReason: "tentativa",
    });
    expect(edit.statusCode).toBe(404);
    const still = await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } });
    expect(still).toMatchObject({ quoteStatus: "DRAFT", quoteApprovedAt: null });
    expect(await eventsOf(os.id, "QUOTE_APPROVED")).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ corridas
/**
 * Roda `before` antes da PRÓXIMA transação do app (e `wrapTx` em volta do tx dela). Simula
 * outra pessoa gravando entre a leitura do service e a gravação.
 */
function onNextTransaction(opts: {
  before?: () => Promise<unknown>;
  wrapTx?: (tx: PrismaClient) => PrismaClient;
}) {
  const original = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
  const spy = vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
    fn: (tx: PrismaClient) => Promise<unknown>,
    options?: unknown,
  ) => {
    spy.mockRestore();
    await opts.before?.();
    return original((tx: PrismaClient) => fn(opts.wrapTx ? opts.wrapTx(tx) : tx), options);
  }) as never);
  return spy;
}

describe("orçamento: corridas", () => {
  it("edição de rascunho com aprovação no meio: 409 WORK_ORDER_CHANGED e itens intactos", async () => {
    const c = await company();
    const os = await draftOrder(c);
    // Entre a leitura da edição e a gravação, a gestão aprova o orçamento.
    onNextTransaction({
      before: () =>
        prisma.workOrder.update({
          where: { id: os.id },
          data: { quoteStatus: "APPROVED", quoteApprovedAt: new Date() },
        }),
    });
    const res = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: [
        os.items[0],
        { kind: "MATERIAL", description: "Capacitor 35 µF", quantity: 1, unitPriceCents: 4500 },
      ],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("WORK_ORDER_CHANGED");
    // A lista "de rascunho" (sem motivo) não passou por cima do orçamento aprovado.
    expect(await prisma.workOrderItem.count({ where: { workOrderId: os.id } })).toBe(1);
    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } })).toMatchObject({
      quoteStatus: "APPROVED",
      totalCents: 25000,
    });
    expect(await eventsOf(os.id, "QUOTE_AMENDED")).toHaveLength(0);
  });

  it("aprovação com a OS alterada depois da releitura: 409 WORK_ORDER_CHANGED, sem aprovar", async () => {
    const c = await company();
    const os = await draftOrder(c);
    // Logo depois da releitura (dentro da transação), outra gravação muda a OS.
    onNextTransaction({
      wrapTx: (tx) => {
        const workOrder = new Proxy(tx.workOrder, {
          get(target, prop) {
            const value = Reflect.get(target, prop) as unknown;
            if (prop !== "findFirst" || typeof value !== "function") return value;
            return async (args: unknown) => {
              const fresh = (await (value as (a: unknown) => Promise<{ updatedAt: Date }>).call(
                target,
                args,
              ))!;
              await target.update({
                where: { id: os.id },
                data: { totalCents: 99900, updatedAt: new Date(fresh.updatedAt.getTime() + 1000) },
              });
              return fresh;
            };
          },
        });
        return new Proxy(tx, {
          get: (target, prop) => (prop === "workOrder" ? workOrder : Reflect.get(target, prop)),
        });
      },
    });
    const res = await approve(c.cookies.owner, os.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("WORK_ORDER_CHANGED");
    expect(await eventsOf(os.id, "QUOTE_APPROVED")).toHaveLength(0);
    // A transação foi desfeita inteira: segue em rascunho, sem a mudança do meio.
    expect(await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } })).toMatchObject({
      quoteStatus: "DRAFT",
      quoteApprovedAt: null,
      totalCents: 25000,
    });
    // Recarregou e aprovou de novo: passa.
    expect((await approve(c.cookies.owner, os.id)).statusCode).toBe(200);
  });

  it("itens mudaram entre a leitura e a transação: aprova o que está gravado e o evento usa o total relido", async () => {
    const c = await company();
    const os = await draftOrder(c);
    // Outra pessoa troca os itens (R$ 250,00 -> R$ 320,00) antes da transação da aprovação.
    onNextTransaction({
      before: async () => {
        await prisma.workOrderItem.updateMany({
          where: { workOrderId: os.id },
          data: { unitPriceCents: 32000, totalCents: 32000 },
        });
        await prisma.workOrder.update({ where: { id: os.id }, data: { totalCents: 32000 } });
      },
    });
    const res = await approve(c.cookies.owner, os.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ quoteStatus: "APPROVED", totalCents: 32000 });
    const events = await eventsOf(os.id, "QUOTE_APPROVED");
    expect(events).toHaveLength(1);
    expect(events[0]!.toValue).toBe(formatMoney(32000));
  });

  it("item com preço a definir entrou no meio: a releitura barra a aprovação (409 PRICE_PENDING)", async () => {
    const c = await company();
    const os = await draftOrder(c);
    onNextTransaction({
      before: () =>
        prisma.workOrderItem.updateMany({
          where: { workOrderId: os.id },
          data: { pricePending: true, unitPriceCents: 0, totalCents: 0 },
        }),
    });
    const res = await approve(c.cookies.owner, os.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("PRICE_PENDING");
    expect(await eventsOf(os.id, "QUOTE_APPROVED")).toHaveLength(0);
  });

  it("aprovação normal: grava quem aprovou e o evento com o total da OS", async () => {
    const c = await company();
    const os = await draftOrder(c);
    const res = await approve(c.cookies.manager, os.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ quoteStatus: "APPROVED", quoteApprovedBy: "Gestor Bruno" });
    const events = await eventsOf(os.id, "QUOTE_APPROVED");
    expect(events).toHaveLength(1);
    expect(events[0]!.toValue).toBe(formatMoney(25000));
  });
});

// ------------------------------------------------------------------ criar já aprovado
describe("criar já aprovado: só a gestão", () => {
  it("financeiro (ou qualquer papel fora da gestão) recebe 403 e nada é gravado", async () => {
    const c = await company();
    const service = new WorkOrdersService(prisma);
    const input = createWorkOrderSchema.parse({
      customerId: c.customer.id,
      title: "Criada já aprovada",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    });
    const before = await prisma.workOrder.count({ where: { organizationId: c.org.id } });
    for (const role of ["FINANCE", "TECHNICIAN"]) {
      const user = await createTestUser(prisma, c.org.id, { role });
      const actor = {
        organizationId: c.org.id,
        userId: user.id,
        userName: user.name,
        role,
        // Mesmo com permissão de escrita (caso a rota mude no futuro), a regra barra.
        permissions: [...permissionsFor(role), "work-orders:write" as const],
      };
      await expect(service.create(actor, input)).rejects.toMatchObject({
        statusCode: 403,
        code: "FORBIDDEN",
      });
    }
    expect(await prisma.workOrder.count({ where: { organizationId: c.org.id } })).toBe(before);

    // A gestão cria já aprovado normalmente.
    const manager = await createTestUser(prisma, c.org.id, { role: "MANAGER", name: "Gestora" });
    const created = await service.create(
      {
        organizationId: c.org.id,
        userId: manager.id,
        userName: manager.name,
        role: "MANAGER",
        permissions: permissionsFor("MANAGER"),
      },
      input,
    );
    expect(created).toMatchObject({ quoteStatus: "APPROVED" });
  });
});
