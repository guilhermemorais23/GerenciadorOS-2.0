// Regras da OS decididas na Fase E (parte A):
// - preço dos itens: gestão define; o técnico não edita itens (etapa 4: o orçamento é da
//   gestão); item antigo com preço "a definir" continua travando a conclusão;
// - reabertura de OS concluída só pela gestão, com motivo no histórico; cancelada não reabre;
// - quantidade fracionada guardada em milésimos e total arredondado para centavos.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  canReopen,
  canSetPrices,
  fromQuantityMilli,
  itemTotal,
  orderTotal,
  toQuantityMilli,
} from "../src/modules/work-orders/work-order-rules.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Method = "GET" | "POST" | "PATCH";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

/** Empresa com dono, gestor, financeiro, um técnico com login, cliente e serviço de R$ 250,00. */
async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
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
  return { org, tech, customer, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

/** Cria pela API (desde a Fase F a OS direta nasce aprovada e precisa de 1 item). */
async function apiOrder(c: Company, body: Record<string, unknown> = {}) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Ar-condicionado pingando",
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar OS falhou: ${res.statusCode} ${res.body}`);
  return res.json();
}

/**
 * OS em rascunho como as gravadas na Fase E (as regras desta fase valem para elas): criada
 * pela API e devolvida ao estado DRAFT, sem aprovação no histórico.
 */
async function createOrder(c: Company, body: Record<string, unknown> = {}) {
  const os = await apiOrder(c, body);
  await prisma.workOrder.update({
    where: { id: os.id },
    data: { quoteStatus: "DRAFT", quoteApprovedAt: null, quoteApprovedById: null },
  });
  await prisma.workOrderEvent.deleteMany({ where: { workOrderId: os.id, type: "QUOTE_APPROVED" } });
  return (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
}

/** OS com orçamento aprovado (como toda OS criada direto desde a Fase F). */
async function approvedOrder(c: Company, body: Record<string, unknown> = {}) {
  return apiOrder(c, body);
}

async function complete(c: Company, id: string, cookie = c.cookies.owner) {
  for (const status of ["IN_PROGRESS", "COMPLETED"]) {
    const res = await call(cookie, "POST", `/work-orders/${id}/status`, { status });
    if (res.statusCode !== 200) throw new Error(`${status}: ${res.statusCode} ${res.body}`);
  }
}

// ------------------------------------------------------------------ regras puras
describe("quantidade fracionada e arredondamento (regras puras)", () => {
  it("converte para milésimos sem erro de número quebrado e recusa mais de 3 casas", () => {
    expect(toQuantityMilli(1.5)).toBe(1500);
    expect(toQuantityMilli(0.1 + 0.2)).toBe(300); // 0.30000000000000004 vira 300
    expect(toQuantityMilli(1.005)).toBe(1005);
    expect(toQuantityMilli(2)).toBe(2000);
    expect(toQuantityMilli(1.2345)).toBeNull();
    expect(fromQuantityMilli(1500)).toBe(1.5);
  });

  it("total do item arredonda para o centavo mais próximo; meio centavo sobe", () => {
    expect(itemTotal(1500, 1000)).toBe(1500); // 1,5 x R$ 10,00 = R$ 15,00
    expect(itemTotal(1333, 10)).toBe(13); // 13,33 centavos -> 13
    expect(itemTotal(1500, 3)).toBe(5); // 4,5 centavos -> 5
    expect(itemTotal(2500, 1)).toBe(3); // 2,5 -> 3
    expect(itemTotal(1, 1)).toBe(0); // 0,001 centavo -> 0
    // Maior valor possível continua exato (abaixo de 2^53).
    expect(itemTotal(10_000_000, 100_000_000)).toBe(1_000_000_000_000);
    // Total da OS = soma das linhas já arredondadas (bate com o PDF).
    expect(
      orderTotal([
        { quantityMilli: 1500, unitPriceCents: 3 },
        { quantityMilli: 1500, unitPriceCents: 3 },
      ]),
    ).toBe(10);
  });

  it("preço e reabertura por papel", () => {
    for (const role of ["OWNER", "ADMIN", "MANAGER"]) {
      expect(canSetPrices(role)).toBe(true);
      expect(canReopen(role, "COMPLETED")).toBe(true);
      expect(canReopen(role, "CANCELED")).toBe(false);
      expect(canReopen(role, "IN_PROGRESS")).toBe(false);
    }
    for (const role of ["TECHNICIAN", "FINANCE"]) {
      expect(canSetPrices(role)).toBe(false);
      expect(canReopen(role, "COMPLETED")).toBe(false);
    }
  });
});

// ------------------------------------------------------------------ quantidade pela API
describe("quantidade fracionada pela API", () => {
  it("1,5 m de cabo a R$ 3,33/m grava 1500 milésimos e total R$ 5,00 (4,995 arredonda)", async () => {
    const ctx = await company();
    const c = await createOrder(ctx);
    const res = await call(ctx.cookies.owner, "PATCH", `/work-orders/${c.id}`, {
      items: [
        { kind: "MATERIAL", description: "Cabo PP 2x1,5", quantity: 1.5, unitPriceCents: 333 },
        { kind: "SERVICE", serviceId: ctx.service.id, quantity: 0.5 },
      ],
    });
    expect(res.statusCode).toBe(200);
    const os = res.json();
    expect(os.items[0]).toMatchObject({ quantity: 1.5, unitPriceCents: 333, totalCents: 500 });
    expect(os.items[1]).toMatchObject({ quantity: 0.5, unitPriceCents: 25000, totalCents: 12500 });
    expect(os.totalCents).toBe(13000);
    const stored = await prisma.workOrderItem.findMany({
      where: { workOrderId: c.id },
      orderBy: { position: "asc" },
    });
    expect(stored.map((i) => i.quantityMilli)).toEqual([1500, 500]);
  });

  it("recusa quantidade zero, negativa ou com mais de 3 casas decimais", async () => {
    const c = await company();
    const os = await createOrder(c);
    for (const quantity of [0, -1, 1.2345]) {
      const res = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
        items: [{ kind: "MATERIAL", description: "Cabo", quantity, unitPriceCents: 100 }],
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details[0].path).toBe("items.0.quantity");
    }
  });
});

// ------------------------------------------------------------------ preço por papel
describe("preço dos itens por plano e papel", () => {
  it("plano Básico: o dono define e muda o preço", async () => {
    const c = await company("BASIC");
    const os = await createOrder(c, {
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1, unitPriceCents: 19900 }],
    });
    expect(os.totalCents).toBe(19900);
    expect(os.permissions.canEditPrices).toBe(true);
    const res = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], unitPriceCents: 15000 }],
    });
    expect(res.json().totalCents).toBe(15000);
  });

  it("plano Equipe: gestor muda o preço; técnico não edita itens (rascunho ou aprovado)", async () => {
    const c = await company();
    const os = await createOrder(c, {
      technicianId: c.tech.id,
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    });
    const byManager = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], unitPriceCents: 22000 }],
    });
    expect(byManager.json().totalCents).toBe(22000);

    const detail = (await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.permissions).toMatchObject({ canEditPrices: false, canEditItems: false });
    const item = detail.items[0];
    // Em rascunho: qualquer lista de itens (até a mesma) é recusada para o técnico.
    for (const items of [
      [{ ...item, unitPriceCents: 1 }],
      [{ ...item, quantity: 2 }],
      [item],
      [],
      [item, { kind: "MATERIAL", description: "Fita", quantity: 1 }],
    ]) {
      const res = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, { items });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("ITEM_LOCKED");
    }
    // Campos de execução continuam com ele.
    const notes = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      technicianNotes: "Dreno entupido",
    });
    expect(notes.statusCode).toBe(200);
    expect(
      (await prisma.workOrderItem.findMany({ where: { workOrderId: os.id } })).map(
        (i) => i.unitPriceCents,
      ),
    ).toEqual([22000]);
  });

  it("item antigo com preço a definir (antes do orçamento) continua travando a conclusão", async () => {
    const c = await company();
    const os = await createOrder(c, {
      technicianId: c.tech.id,
      items: [{ kind: "MATERIAL", description: "Capacitor 35 µF", quantity: 1, unitPriceCents: 1 }],
    });
    // Simula dado antigo: OS sem orçamento (NONE) com material lançado pelo técnico sem preço.
    await prisma.workOrder.update({
      where: { id: os.id },
      data: { quoteStatus: "NONE", totalCents: 0 },
    });
    await prisma.workOrderItem.updateMany({
      where: { workOrderId: os.id },
      data: { pricePending: true, unitPriceCents: 0, totalCents: 0 },
    });
    const pending = (await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).json();
    expect(pending.items[0]).toMatchObject({ pricePending: true, unitPriceCents: 0 });

    await call(c.cookies.tech, "POST", `/work-orders/${os.id}/status`, { status: "IN_PROGRESS" });
    const blocked = await call(c.cookies.tech, "POST", `/work-orders/${os.id}/status`, {
      status: "COMPLETED",
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("PRICE_PENDING");

    // O técnico não define o preço; a gestão salva sem valor (continua pendente) e com valor.
    const byTech = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...pending.items[0], unitPriceCents: 4500 }],
    });
    expect(byTech.statusCode).toBe(403);
    const { unitPriceCents: _zero, ...noValue } = pending.items[0];
    void _zero;
    const still = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: [noValue],
    });
    expect(still.statusCode, still.body).toBe(200);
    expect(still.json().items[0].pricePending).toBe(true);
    const priced = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...noValue, unitPriceCents: 4500 }],
    });
    // OS antiga (sem orçamento): a gestão muda itens sem precisar de motivo.
    expect(priced.statusCode).toBe(200);
    expect(priced.json().items[0]).toMatchObject({ pricePending: false, totalCents: 4500 });
    const done = await call(c.cookies.tech, "POST", `/work-orders/${os.id}/status`, {
      status: "COMPLETED",
    });
    expect(done.statusCode).toBe(200);
  });
});

// ------------------------------------------------------------------ reabertura
describe("reabrir OS concluída", () => {
  it("gestão reabre com motivo: volta para Em andamento, sem data de conclusão, motivo no histórico", async () => {
    const c = await company();
    for (const who of ["owner", "manager"] as const) {
      const os = await approvedOrder(c);
      await complete(c, os.id);
      const detail = (await call(c.cookies[who], "GET", `/work-orders/${os.id}`)).json();
      expect(detail.permissions.canReopen).toBe(true);
      const res = await call(c.cookies[who], "POST", `/work-orders/${os.id}/reopen`, {
        reason: "Cliente ligou: voltou a pingar",
      });
      expect(res.statusCode).toBe(200);
      const reopened = res.json();
      expect(reopened.status).toBe("IN_PROGRESS");
      expect(reopened.completedAt).toBeNull();
      expect(reopened.permissions.canEdit).toBe(true);
      expect(reopened.events.at(-1)).toMatchObject({
        type: "REOPENED",
        fromValue: "COMPLETED",
        toValue: "IN_PROGRESS",
        note: "Cliente ligou: voltou a pingar",
      });
      // Pode concluir de novo.
      const again = await call(c.cookies[who], "POST", `/work-orders/${os.id}/status`, {
        status: "COMPLETED",
      });
      expect(again.statusCode).toBe(200);
    }
  });

  it("técnico e financeiro não reabrem; motivo é obrigatório; cancelada não reabre", async () => {
    const c = await company();
    const os = await approvedOrder(c, { technicianId: c.tech.id });
    await complete(c, os.id, c.cookies.tech);
    const techView = (await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).json();
    expect(techView.permissions.canReopen).toBe(false);
    const byTech = await call(c.cookies.tech, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "quero mexer",
    });
    expect(byTech.statusCode).toBe(403);
    const byFinance = await call(c.cookies.finance, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "quero mexer",
    });
    expect(byFinance.statusCode).toBe(403);
    const noReason = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "  ",
    });
    expect(noReason.statusCode).toBe(400);

    const canceled = await createOrder(c);
    await call(c.cookies.owner, "POST", `/work-orders/${canceled.id}/status`, {
      status: "CANCELED",
    });
    const reopenCanceled = await call(
      c.cookies.owner,
      "POST",
      `/work-orders/${canceled.id}/reopen`,
      {
        reason: "engano",
      },
    );
    expect(reopenCanceled.statusCode).toBe(409);
    const open = await createOrder(c);
    const reopenOpen = await call(c.cookies.owner, "POST", `/work-orders/${open.id}/reopen`, {
      reason: "engano",
    });
    expect(reopenOpen.statusCode).toBe(409);
  });

  it("OS de outra empresa não é reaberta (404)", async () => {
    const a = await company();
    const b = await company();
    const os = await approvedOrder(a);
    await complete(a, os.id);
    const res = await call(b.cookies.owner, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "tentativa",
    });
    expect(res.statusCode).toBe(404);
    const still = await prisma.workOrder.findUnique({ where: { id: os.id } });
    expect(still?.status).toBe("COMPLETED");
  });
});

// ------------------------------------------------------------------ garantia (etapa 3)
describe("garantia da OS (sim/não)", () => {
  it("começa desligada; ligada exige 1 a 3650 dias; desligada apaga os dias", async () => {
    const c = await company();
    const os = await createOrder(c);
    expect(os).toMatchObject({ warrantyEnabled: false, warrantyDays: null });
    const patch = (body: Record<string, unknown>) =>
      call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, body);

    for (const body of [
      { warrantyEnabled: true },
      { warrantyEnabled: true, warrantyDays: null },
      { warrantyEnabled: true, warrantyDays: 0 },
      { warrantyEnabled: true, warrantyDays: 3651 },
    ]) {
      const res = await patch(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.details[0].path).toBe("warrantyDays");
    }
    const on = await patch({ warrantyEnabled: true, warrantyDays: 90 });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ warrantyEnabled: true, warrantyDays: 90 });
    // Trocar só os dias mantém ligada.
    expect((await patch({ warrantyDays: 30 })).json()).toMatchObject({
      warrantyEnabled: true,
      warrantyDays: 30,
    });
    // Desligar com dias junto é erro (não perde o que foi digitado sem querer).
    expect((await patch({ warrantyEnabled: false, warrantyDays: 30 })).statusCode).toBe(400);
    const off = await patch({ warrantyEnabled: false });
    expect(off.json()).toMatchObject({ warrantyEnabled: false, warrantyDays: null });
    // Religar sem dias: os dias antigos foram apagados, então pede de novo.
    expect((await patch({ warrantyEnabled: true })).statusCode).toBe(400);
  });

  it("compatível com a tela antiga: mandar só os dias liga; mandar null desliga", async () => {
    const c = await company();
    const os = await createOrder(c);
    const on = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, { warrantyDays: 90 });
    expect(on.json()).toMatchObject({ warrantyEnabled: true, warrantyDays: 90 });
    const off = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      warrantyDays: null,
    });
    expect(off.json()).toMatchObject({ warrantyEnabled: false, warrantyDays: null });
  });

  it("só a gestão mexe na garantia: técnico e financeiro 403", async () => {
    const c = await company();
    const os = await createOrder(c, { technicianId: c.tech.id });
    for (const cookie of [c.cookies.tech, c.cookies.finance]) {
      const res = await call(cookie, "PATCH", `/work-orders/${os.id}`, {
        warrantyEnabled: true,
        warrantyDays: 90,
      });
      expect(res.statusCode).toBe(403);
    }
    const stored = await prisma.workOrder.findUniqueOrThrow({ where: { id: os.id } });
    expect(stored).toMatchObject({ warrantyEnabled: false, warrantyDays: null });
  });
});
