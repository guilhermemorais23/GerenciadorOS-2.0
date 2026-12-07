// Orçamentos (Fase F): cadastro próprio da gestão; aprovar cria a OS.
// Cobrem: regras puras (número, título da OS, resumo das mudanças), permissões por papel
// (técnico fora, financeiro só lê), plano Básico x Equipe na escolha do técnico, aprovar
// cria UMA OS só (clique duplo e corrida), itens copiados e fixos na OS, histórico,
// recusa, busca/abas e isolamento entre empresas.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  canDecideQuote,
  describeQuoteChanges,
  formatQuoteNumber,
  isQuoteEditable,
  workOrderTitleFromQuote,
} from "../src/modules/quotes/quote-rules.js";
import { formatMoney } from "../src/modules/reports/report-data.js";
import { effectivePermissions } from "../src/shared/plans.js";
import { permissionsFor } from "../src/shared/permissions.js";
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

/** Empresa com dono, gestor, financeiro, técnico com login, cliente com endereço e serviço. */
async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER", name: "Gestor Bruno" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN", name: "Carlos" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Silva", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: {
      organizationId: org.id,
      type: "PERSON",
      name: "Mariana Lima",
      address: "Rua das Flores, 10",
      city: "Recife",
    },
  });
  const other = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: "Mercado Azul" },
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
  return { org, plan, owner, techUser, tech, customer, other, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

/** Itens padrão: 1 serviço do cadastro + 1,5 m de material avulso (R$ 3,33/m = R$ 5,00). */
const defaultItems = (c: Company) => [
  { kind: "SERVICE", serviceId: c.service.id, quantity: 1 },
  { kind: "MATERIAL", description: "Cabo PP 2x1,5", quantity: 1.5, unitPriceCents: 333 },
];

async function createQuote(c: Company, body: Record<string, unknown> = {}, cookie?: string) {
  const res = await call(cookie ?? c.cookies.owner, "POST", "/quotes", {
    customerId: c.customer.id,
    address: "Rua das Flores, 10",
    items: defaultItems(c),
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar orçamento: ${res.statusCode} ${res.body}`);
  return res.json();
}

const approve = (cookie: string, id: string, body?: unknown) =>
  call(cookie, "POST", `/quotes/${id}/approve`, body);

// ------------------------------------------------------------------ regras puras
describe("orçamento: regras puras", () => {
  it("número ORC-00001, só rascunho muda e só a gestão decide", () => {
    expect(formatQuoteNumber(7)).toBe("ORC-00007");
    expect(isQuoteEditable("DRAFT")).toBe(true);
    expect(isQuoteEditable("APPROVED")).toBe(false);
    expect(isQuoteEditable("REJECTED")).toBe(false);
    for (const role of ["OWNER", "ADMIN", "MANAGER"]) {
      expect(canDecideQuote(role, "DRAFT")).toBe(true);
      expect(canDecideQuote(role, "APPROVED")).toBe(false);
    }
    for (const role of ["TECHNICIAN", "FINANCE"]) expect(canDecideQuote(role, "DRAFT")).toBe(false);
  });

  it("título da OS vem dos itens (com limite de 120) e o resumo das mudanças vai ao histórico", () => {
    expect(workOrderTitleFromQuote(3, [{ description: "Limpeza de split" }])).toBe(
      "Limpeza de split",
    );
    expect(workOrderTitleFromQuote(3, [{ description: "Limpeza" }, { description: "Cabo" }])).toBe(
      "Limpeza e mais 1 item",
    );
    expect(workOrderTitleFromQuote(3, [])).toBe("Orçamento ORC-00003");
    const long = workOrderTitleFromQuote(3, [
      { description: "x".repeat(200) },
      { description: "a" },
      { description: "b" },
    ]);
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("e mais 2 itens")).toBe(true);
    expect(
      describeQuoteChanges({
        customer: { from: "A", to: "B" },
        items: { from: "R$ 1,00", to: "R$ 2,00", count: 2 },
        address: true,
      }),
    ).toEqual(["Cliente: A -> B", "Itens: R$ 1,00 -> R$ 2,00", "Endereço"]);
    expect(describeQuoteChanges({})).toEqual([]);
  });

  it("permissões efetivas: técnico não vê orçamento; financeiro só lê; nos dois planos", () => {
    for (const plan of ["BASIC", "TEAM"]) {
      const perms = (role: string) => effectivePermissions(permissionsFor(role), plan, []);
      expect(perms("TECHNICIAN")).not.toContain("quotes:read");
      expect(perms("FINANCE")).toContain("quotes:read");
      expect(perms("FINANCE")).not.toContain("quotes:write");
      for (const role of ["OWNER", "ADMIN", "MANAGER"])
        expect(perms(role)).toContain("quotes:write");
    }
  });
});

// ------------------------------------------------------------------ cadastro
describe("orçamento: criar, editar, histórico e lista", () => {
  it("cria rascunho com número por empresa, itens calculados no servidor e histórico", async () => {
    const c = await company();
    const q = await createQuote(c, { notes: "Cliente prefere de manhã", totalCents: 1 });
    expect(q).toMatchObject({
      number: 1,
      code: "ORC-00001",
      status: "DRAFT",
      address: "Rua das Flores, 10",
      notes: "Cliente prefere de manhã",
      // 250,00 + 1,5 x 3,33 (4,995 -> 5,00) = 255,00; o total enviado é ignorado.
      totalCents: 25500,
      workOrder: null,
      customer: { id: c.customer.id, name: "Mariana Lima", archived: false },
      permissions: { canEdit: true, canApprove: true, canReject: true, canAssign: true },
    });
    expect(q.items).toEqual([
      expect.objectContaining({ description: "Limpeza de split", quantity: 1, totalCents: 25000 }),
      expect.objectContaining({
        kind: "MATERIAL",
        quantity: 1.5,
        unitPriceCents: 333,
        totalCents: 500,
      }),
    ]);
    expect(q.events).toEqual([
      expect.objectContaining({
        type: "CREATED",
        userName: "Dona Ana",
        note: `Total ${formatMoney(25500)}`,
      }),
    ]);
    const second = await createQuote(c, {}, c.cookies.manager);
    expect(second.code).toBe("ORC-00002");
    // Outra empresa começa do 1.
    const d = await company();
    expect((await createQuote(d)).code).toBe("ORC-00001");
    // A numeração das OS é separada.
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: c.org.id } });
    expect(stored).toMatchObject({ quoteSeq: 2, workOrderSeq: 0 });
  });

  it("edição grava o que mudou no histórico; formulário igual não registra nada", async () => {
    const c = await company();
    const q = await createQuote(c);
    const edit = await call(c.cookies.manager, "PATCH", `/quotes/${q.id}`, {
      customerId: c.other.id,
      address: "Av. Central, 500",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 2 }],
    });
    expect(edit.statusCode).toBe(200);
    const body = edit.json();
    expect(body).toMatchObject({ totalCents: 50000, customer: { name: "Mercado Azul" } });
    const last = body.events.at(-1);
    expect(last).toMatchObject({ type: "UPDATED", userName: "Gestor Bruno" });
    expect(last.note).toBe(
      `Cliente: Mariana Lima -> Mercado Azul · Itens: ${formatMoney(25500)} -> ${formatMoney(50000)} · Endereço`,
    );
    // A tela manda o formulário inteiro de novo: nada muda, nada no histórico.
    const same = await call(c.cookies.manager, "PATCH", `/quotes/${q.id}`, {
      customerId: c.other.id,
      address: "Av. Central, 500",
      notes: null,
      items: body.items.map((i: Record<string, unknown>) => ({
        kind: i.kind,
        serviceId: i.serviceId,
        description: i.description,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
      })),
    });
    expect(same.statusCode).toBe(200);
    expect(same.json().events).toHaveLength(2);
  });

  it("valida cliente, item e serviço (de outra empresa ou arquivado)", async () => {
    const c = await company();
    const d = await company();
    const foreignCustomer = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: d.customer.id,
      items: defaultItems(c),
    });
    expect(foreignCustomer.statusCode).toBe(400);
    expect(foreignCustomer.json().error.details[0].path).toBe("customerId");
    const foreignService = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: [{ kind: "SERVICE", serviceId: d.service.id, quantity: 1 }],
    });
    expect(foreignService.statusCode).toBe(400);
    expect(foreignService.json().error.details[0].path).toBe("items.0.serviceId");
    const noPrice = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: [{ kind: "MATERIAL", description: "Cabo", quantity: 1 }],
    });
    expect(noPrice.json().error.details[0].path).toBe("items.0.unitPriceCents");
    const badQty = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: [{ kind: "MATERIAL", description: "Cabo", quantity: 1.2345, unitPriceCents: 1 }],
    });
    expect(badQty.statusCode).toBe(400);
    // Quantidade e preço máximos juntos passariam do que o banco guarda: 400 claro, não 500.
    const huge = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: [
        { kind: "MATERIAL", description: "Lote", quantity: 10_000, unitPriceCents: 100_000_000 },
      ],
    });
    expect(huge.statusCode).toBe(400);
    expect(huge.json().error.details[0].path).toBe("items.0.unitPriceCents");
    const sumTooHigh = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: Array.from({ length: 3 }, () => ({
        kind: "MATERIAL",
        description: "Lote",
        quantity: 10,
        unitPriceCents: 100_000_000,
      })),
    });
    expect(sumTooHigh.statusCode).toBe(400);
    expect(sumTooHigh.json().error.details[0].path).toBe("items");

    // Serviço arquivado depois: continua valendo no orçamento que já o tinha; novo não aceita.
    const q = await createQuote(c);
    await prisma.service.update({ where: { id: c.service.id }, data: { archivedAt: new Date() } });
    const keep = await call(c.cookies.owner, "PATCH", `/quotes/${q.id}`, {
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 3 }],
    });
    expect(keep.statusCode).toBe(200);
    const fresh = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    });
    expect(fresh.statusCode).toBe(400);
  });

  it("lista com busca, abas por situação e contadores", async () => {
    const c = await company();
    const a = await createQuote(c);
    const b = await createQuote(c, { customerId: c.other.id });
    await call(c.cookies.owner, "POST", `/quotes/${b.id}/reject`, { reason: "Achou caro" });
    const all = (await call(c.cookies.owner, "GET", "/quotes")).json();
    expect(all.data.map((q: { code: string }) => q.code)).toEqual(["ORC-00002", "ORC-00001"]);
    expect(all.counts).toEqual({ DRAFT: 1, REJECTED: 1 });
    expect(all.data[0]).toMatchObject({ itemCount: 2, customer: { name: "Mercado Azul" } });
    const drafts = (await call(c.cookies.owner, "GET", "/quotes?status=DRAFT")).json();
    expect(drafts.data.map((q: { id: string }) => q.id)).toEqual([a.id]);
    const byName = (await call(c.cookies.owner, "GET", "/quotes?search=mercado")).json();
    expect(byName.data.map((q: { id: string }) => q.id)).toEqual([b.id]);
    const byNumber = (await call(c.cookies.owner, "GET", "/quotes?search=ORC-00001")).json();
    expect(byNumber.data.map((q: { id: string }) => q.id)).toEqual([a.id]);
  });
});

// ------------------------------------------------------------------ permissões
describe("orçamento: quem pode o quê", () => {
  it("técnico: 403 em tudo; financeiro: lê mas não cria, edita, aprova nem recusa", async () => {
    const c = await company();
    const q = await createQuote(c);
    for (const [method, url] of [
      ["GET", "/quotes"],
      ["GET", `/quotes/${q.id}`],
      ["POST", "/quotes"],
      ["PATCH", `/quotes/${q.id}`],
      ["POST", `/quotes/${q.id}/approve`],
      ["POST", `/quotes/${q.id}/reject`],
    ] as const) {
      const res = await call(c.cookies.tech, method, url, { customerId: c.customer.id });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    const read = await call(c.cookies.finance, "GET", `/quotes/${q.id}`);
    expect(read.statusCode).toBe(200);
    expect(read.json().permissions).toMatchObject({
      canEdit: false,
      canApprove: false,
      canReject: false,
    });
    for (const [method, url] of [
      ["POST", "/quotes"],
      ["PATCH", `/quotes/${q.id}`],
      ["POST", `/quotes/${q.id}/approve`],
      ["POST", `/quotes/${q.id}/reject`],
    ] as const) {
      const res = await call(c.cookies.finance, method, url, { customerId: c.customer.id });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    const still = await prisma.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(still.status).toBe("DRAFT");
  });

  it("isolamento: outra empresa não vê, não edita, não aprova (404) e não aparece na lista", async () => {
    const a = await company();
    const b = await company();
    const q = await createQuote(a);
    expect((await call(b.cookies.owner, "GET", `/quotes/${q.id}`)).statusCode).toBe(404);
    expect(
      (await call(b.cookies.owner, "PATCH", `/quotes/${q.id}`, { notes: "invasão" })).statusCode,
    ).toBe(404);
    expect((await approve(b.cookies.owner, q.id)).statusCode).toBe(404);
    expect((await call(b.cookies.owner, "POST", `/quotes/${q.id}/reject`)).statusCode).toBe(404);
    expect((await call(b.cookies.owner, "GET", "/quotes")).json().meta.total).toBe(0);
    expect(await prisma.workOrder.count({ where: { quoteId: q.id } })).toBe(0);
  });
});

// ------------------------------------------------------------------ aprovação
describe("aprovar = criar a OS", () => {
  it("plano Equipe: cria a OS com cliente, endereço, itens copiados, técnico e data", async () => {
    const c = await company();
    const q = await createQuote(c, { notes: "Levar escada" });
    const res = await approve(c.cookies.manager, q.id, {
      technicianId: c.tech.id,
      scheduledDate: "2027-04-02",
    });
    expect(res.statusCode).toBe(200);
    const approved = res.json();
    expect(approved).toMatchObject({
      status: "APPROVED",
      permissions: { canEdit: false, canApprove: false, canReject: false },
      workOrder: {
        code: "OS-00001",
        status: "SCHEDULED",
        scheduledDate: "2027-04-02",
        technician: { id: c.tech.id, name: "Carlos Silva" },
      },
    });
    expect(approved.events.at(-1)).toMatchObject({
      type: "APPROVED",
      userName: "Gestor Bruno",
      note: `OS-00001 criada · ${formatMoney(25500)}`,
    });

    const os = (await call(c.cookies.owner, "GET", `/work-orders/${approved.workOrder.id}`)).json();
    expect(os).toMatchObject({
      title: "Limpeza de split e mais 1 item",
      description: "Levar escada",
      address: "Rua das Flores, 10",
      customer: { id: c.customer.id },
      service: { id: c.service.id },
      technician: { id: c.tech.id },
      totalCents: 25500,
      quoteStatus: "APPROVED",
      quoteApprovedBy: "Gestor Bruno",
      quote: { id: q.id, code: "ORC-00001" },
      scheduledDate: "2027-04-02",
    });
    expect(
      os.items.map((i: { description: string; quantity: number; unitPriceCents: number }) => [
        i.description,
        i.quantity,
        i.unitPriceCents,
      ]),
    ).toEqual([
      ["Limpeza de split", 1, 25000],
      ["Cabo PP 2x1,5", 1.5, 333],
    ]);
    expect(os.events.map((e: { type: string }) => e.type)).toEqual([
      "CREATED",
      "QUOTE_APPROVED",
      "ASSIGNED",
    ]);
    expect(os.events[0].note).toBe("Criada a partir do orçamento ORC-00001");
    // O técnico recebe o aviso no sino e vê a OS.
    expect(
      await prisma.notification.count({
        where: { userId: c.techUser.id, workOrderId: os.id, type: "WORK_ORDER_ASSIGNED" },
      }),
    ).toBe(1);
    expect((await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).statusCode).toBe(200);
    // Na lista de OS aparece o vínculo com o orçamento.
    const list = (await call(c.cookies.owner, "GET", "/work-orders")).json();
    expect(list.data[0].quote).toEqual({ id: q.id, code: "ORC-00001" });

    // Trocar o técnico depois continua na OS (plano Equipe).
    const other = await prisma.technician.create({
      data: { organizationId: c.org.id, name: "Paula Reis" },
    });
    const swap = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      technicianId: other.id,
    });
    expect(swap.json().technician).toMatchObject({ id: other.id });
  });

  it("itens aprovados ficam fixos: técnico não mexe; gestão só com motivo; orçamento trava", async () => {
    const c = await company();
    const q = await createQuote(c);
    const { workOrder } = (
      await approve(c.cookies.owner, q.id, { technicianId: c.tech.id })
    ).json();
    const os = (await call(c.cookies.owner, "GET", `/work-orders/${workOrder.id}`)).json();
    const byTech = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], unitPriceCents: 1 }],
    });
    expect(byTech.statusCode).toBe(403);
    expect(byTech.json().error.code).toBe("QUOTE_LOCKED");
    const noReason = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      items: [{ ...os.items[0], unitPriceCents: 1 }],
    });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json().error.details[0].path).toBe("itemsChangeReason");
    // O orçamento aprovado não volta a rascunho nem muda.
    const edit = await call(c.cookies.owner, "PATCH", `/quotes/${q.id}`, { notes: "mudar" });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error).toMatchObject({
      code: "QUOTE_ALREADY_APPROVED",
      details: { workOrderId: os.id },
    });
    const reject = await call(c.cookies.owner, "POST", `/quotes/${q.id}/reject`);
    expect(reject.json().error.code).toBe("QUOTE_ALREADY_APPROVED");
    const again = await approve(c.cookies.owner, q.id);
    expect(again.statusCode).toBe(409);
    const items = await prisma.workOrderItem.findMany({ where: { workOrderId: os.id } });
    expect(items.map((i) => i.unitPriceCents).sort((x, y) => x - y)).toEqual([333, 25000]);
  });

  it("clique duplo (e duas pessoas ao mesmo tempo) criam UMA OS só", async () => {
    const c = await company();
    for (const cookies of [
      [c.cookies.owner, c.cookies.owner],
      [c.cookies.owner, c.cookies.manager, c.cookies.manager],
    ]) {
      const q = await createQuote(c);
      const results = await Promise.all(cookies.map((cookie) => approve(cookie, q.id)));
      const codes = results.map((r) => r.statusCode).sort();
      expect(codes.filter((s) => s === 200)).toHaveLength(1);
      expect(codes.filter((s) => s !== 200).every((s) => s === 409)).toBe(true);
      expect(await prisma.workOrder.count({ where: { quoteId: q.id } })).toBe(1);
      expect(await prisma.quoteEvent.count({ where: { quoteId: q.id, type: "APPROVED" } })).toBe(1);
    }
    // Números de OS sem buraco nem repetição.
    const numbers = (
      await prisma.workOrder.findMany({
        where: { organizationId: c.org.id },
        select: { number: true },
      })
    ).map((o) => o.number);
    expect(numbers.sort()).toEqual([1, 2]);
    // O banco também barra uma segunda OS para o mesmo orçamento (WorkOrder.quoteId único).
    const linked = await prisma.workOrder.findFirstOrThrow({ where: { organizationId: c.org.id } });
    await expect(
      prisma.workOrder.create({
        data: {
          organizationId: c.org.id,
          number: 99,
          customerId: c.customer.id,
          title: "Cópia",
          priority: "MEDIUM",
          status: "OPEN",
          quoteId: linked.quoteId,
        },
      }),
    ).rejects.toThrow();
  });

  it("plano Básico: sem escolha de técnico (403 se mandar); o dono aprova e faz", async () => {
    const c = await company("BASIC");
    const q = await createQuote(c);
    expect(q.permissions.canAssign).toBe(false);
    const withTech = await approve(c.cookies.owner, q.id, { technicianId: c.tech.id });
    expect(withTech.statusCode).toBe(403);
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("DRAFT");
    const ok = await approve(c.cookies.owner, q.id, { scheduledDate: "2027-05-10" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().workOrder).toMatchObject({ technician: null, scheduledDate: "2027-05-10" });
    // Sem corpo também aprova (sem técnico e sem data).
    const q2 = await createQuote(c);
    const bare = await app.inject({
      method: "POST",
      url: `/api/v1/quotes/${q2.id}/approve`,
      headers: { cookie: c.cookies.owner },
    });
    expect(bare.statusCode).toBe(200);
    expect(bare.json().workOrder.status).toBe("OPEN");
  });

  it("não aprova vazio, com cliente arquivado, técnico de outra empresa nem data inválida", async () => {
    const c = await company();
    const d = await company();
    const empty = await createQuote(c, { items: [] });
    const res = await approve(c.cookies.owner, empty.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("QUOTE_EMPTY");
    const q = await createQuote(c);
    const foreignTech = await approve(c.cookies.owner, q.id, { technicianId: d.tech.id });
    expect(foreignTech.statusCode).toBe(400);
    const badDate = await approve(c.cookies.owner, q.id, { scheduledDate: "2027-13-01" });
    expect(badDate.statusCode).toBe(400);
    await prisma.customer.update({
      where: { id: c.customer.id },
      data: { archivedAt: new Date() },
    });
    const archived = await approve(c.cookies.owner, q.id);
    expect(archived.statusCode).toBe(400);
    expect(archived.json().error.details[0].path).toBe("customerId");
    expect(await prisma.workOrder.count({ where: { organizationId: c.org.id } })).toBe(0);
  });
});

// ------------------------------------------------------------------ recusa
describe("recusar", () => {
  it("motivo opcional no histórico; recusado não aprova nem volta a rascunho", async () => {
    const c = await company();
    const q = await createQuote(c);
    const res = await call(c.cookies.manager, "POST", `/quotes/${q.id}/reject`, {
      reason: "Cliente achou caro",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "REJECTED", rejectionReason: "Cliente achou caro" });
    expect(res.json().events.at(-1)).toMatchObject({
      type: "REJECTED",
      note: "Cliente achou caro",
      userName: "Gestor Bruno",
    });
    const late = await approve(c.cookies.owner, q.id);
    expect(late.statusCode).toBe(409);
    expect(late.json().error.code).toBe("QUOTE_REJECTED");
    expect(
      (await call(c.cookies.owner, "PATCH", `/quotes/${q.id}`, { notes: "x" })).statusCode,
    ).toBe(409);
    // Sem motivo também recusa.
    const q2 = await createQuote(c);
    const bare = await app.inject({
      method: "POST",
      url: `/api/v1/quotes/${q2.id}/reject`,
      headers: { cookie: c.cookies.owner },
    });
    expect(bare.json()).toMatchObject({ status: "REJECTED", rejectionReason: null });
  });
});

// ------------------------------------------------------------------ Nova OS direta
describe("Nova OS direta (urgência) e OS antigas", () => {
  it("OS direta nasce aprovada pela gestão e sem orçamento ligado", async () => {
    const c = await company();
    const res = await call(c.cookies.manager, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Urgência: disjuntor caindo",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
      // O antigo "approveQuote: false" é ignorado: não existe mais rascunho dentro da OS.
      approveQuote: false,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      quoteStatus: "APPROVED",
      quoteApprovedBy: "Gestor Bruno",
      quote: null,
    });
    const tech = await createTestUser(prisma, c.org.id, { role: "TECHNICIAN" });
    const techCookie = (await loginAs(app, tech.email)).cookie;
    const byTech = await call(techCookie, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Técnico tentando abrir",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
    });
    expect(byTech.statusCode).toBe(403);
  });
});
