// Financeiro (Fase H): cobranças com parcelas. Cobrem: cada condição de pagamento na Nova OS,
// na aprovação do orçamento e no "Virar OS"; baixa por parcela (Parcial -> Paga), desfazer e
// clique duplo; o "vence na conclusão"; aditivo (recalcula, ajuste e crédito); OS cancelada;
// troca da condição; cobrança avulsa; abas, filtros e cartões; permissões (técnico fora,
// papel ∩ plano) e isolamento entre empresas. E o "Para hoje" do painel (data sem hora).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { localDayKey } from "../src/shared/day.js";
import { addDaysToDay, addMonthsToDay } from "../src/modules/finance/receivable-rules.js";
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

type Method = "GET" | "POST" | "PATCH" | "PUT";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

const today = localDayKey(new Date());

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER", name: "Gestor Bruno" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE", name: "Fin Carla" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Silva", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Mariana Lima" },
  });
  const other = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: "Padaria Sol" },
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
  return { org, customer, other, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

/** Nova OS direta (nasce aprovada) com o serviço x quantidade e a condição de pagamento. */
async function directOrder(c: Company, quantity = 1, paymentTerms?: unknown) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Atendimento",
    items: [{ kind: "SERVICE", serviceId: c.service.id, quantity }],
    ...(paymentTerms ? { paymentTerms } : {}),
  });
  if (res.statusCode !== 201) throw new Error(`OS: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; code: string; paymentStatus: string | null };
}

type Rec = {
  id: string;
  amountCents: number;
  dueDate: string | null;
  installment: number;
  installmentCount: number;
  status: string;
  situation: string;
  kind: string;
  description: string;
  cardInstallments: number | null;
};

async function billing(c: Company, workOrderId: string, cookie = c.cookies.owner) {
  const res = await call(cookie, "GET", `/finance/work-orders/${workOrderId}`);
  if (res.statusCode !== 200) throw new Error(`cobranças: ${res.statusCode} ${res.body}`);
  return res.json() as {
    terms: { type: string } | null;
    termsLabel: string;
    receivables: Rec[];
    permissions: { canWrite: boolean; canEditTerms: boolean };
  };
}

const settle = (cookie: string, id: string, body: unknown = { paymentMethod: "PIX" }) =>
  call(cookie, "POST", `/finance/receivables/${id}/settle`, body);
const unsettle = (cookie: string, id: string) =>
  call(cookie, "POST", `/finance/receivables/${id}/unsettle`, {});
const sum = (rows: { amountCents: number; status: string }[]) =>
  rows.filter((r) => r.status !== "CANCELED").reduce((s, r) => s + r.amountCents, 0);

async function orderStatus(id: string) {
  return prisma.workOrder.findUniqueOrThrow({
    where: { id },
    select: { paymentStatus: true, paidAt: true, totalCents: true },
  });
}

describe("condição de pagamento cria as parcelas", () => {
  it("Nova OS direta: à vista, entrada + restante, cartão, parcelado e faturado", async () => {
    const c = await company();
    // À vista (padrão): 1 cobrança que vence na conclusão.
    const cash = await directOrder(c);
    const b1 = await billing(c, cash.id);
    expect(b1.terms).toMatchObject({ type: "CASH" });
    expect(b1.receivables).toEqual([
      expect.objectContaining({
        amountCents: 25000,
        dueDate: null,
        installment: 1,
        status: "OPEN",
      }),
    ]);
    expect(cash.paymentStatus).toBe("PENDING");

    // Entrada 30% (vence hoje) + restante numa data.
    const rest = addDaysToDay(today, 20);
    const down = await directOrder(c, 1, {
      type: "DOWN_PAYMENT",
      downPercent: 30,
      restDueDate: rest,
    });
    const b2 = await billing(c, down.id);
    expect(b2.receivables.map((r) => [r.amountCents, r.dueDate])).toEqual([
      [7500, today],
      [17500, rest],
    ]);
    expect(b2.termsLabel).toMatch(/Entrada 30%/);

    // Cartão em 10x: 1 cobrança, só informa as vezes.
    const card = await directOrder(c, 1, { type: "CARD", cardInstallments: 10 });
    expect((await billing(c, card.id)).receivables).toEqual([
      expect.objectContaining({ amountCents: 25000, cardInstallments: 10 }),
    ]);

    // Parcelado direto 3x de R$ 250,00 (centavo na 1ª).
    const first = addDaysToDay(today, 10);
    const inst = await directOrder(c, 1, { type: "INSTALLMENTS", count: 3, firstDueDate: first });
    const b4 = await billing(c, inst.id);
    expect(b4.receivables.map((r) => [r.amountCents, r.dueDate, r.installmentCount])).toEqual([
      [8334, first, 3],
      [8333, addMonthsToDay(first, 1), 3],
      [8333, addMonthsToDay(first, 2), 3],
    ]);
    expect(sum(b4.receivables)).toBe(25000);

    // Faturado 30 dias: vence 30 dias após a conclusão.
    const inv = await directOrder(c, 1, { type: "INVOICED" });
    expect((await billing(c, inv.id)).receivables[0]).toMatchObject({ dueDate: null });
    await call(c.cookies.owner, "POST", `/work-orders/${inv.id}/status`, { status: "IN_PROGRESS" });
    const done = await call(c.cookies.owner, "POST", `/work-orders/${inv.id}/status`, {
      status: "COMPLETED",
    });
    expect(done.statusCode).toBe(200);
    expect((await billing(c, inv.id)).receivables[0]!.dueDate).toBe(addDaysToDay(today, 30));

    // Entrada maior que o total: 400 no campo paymentTerms, e nada é criado.
    const before = await prisma.workOrder.count({ where: { organizationId: c.org.id } });
    const bad = await call(c.cookies.owner, "POST", "/work-orders", {
      customerId: c.customer.id,
      title: "Entrada alta",
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
      paymentTerms: { type: "DOWN_PAYMENT", downCents: 30000 },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details[0].path).toBe("paymentTerms");
    expect(await prisma.workOrder.count({ where: { organizationId: c.org.id } })).toBe(before);
  });

  it("aprovação do orçamento e Virar OS do chamado aceitam a condição", async () => {
    const c = await company();
    const q = await call(c.cookies.owner, "POST", "/quotes", {
      customerId: c.customer.id,
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 2 }],
    });
    const approved = await call(c.cookies.owner, "POST", `/quotes/${q.json().id}/approve`, {
      paymentTerms: { type: "INSTALLMENTS", count: 2, firstDueDate: addDaysToDay(today, 5) },
    });
    expect(approved.statusCode).toBe(200);
    const fromQuote = approved.json().workOrder as { id: string };
    expect((await billing(c, fromQuote.id)).receivables.map((r) => r.amountCents)).toEqual([
      25000, 25000,
    ]);

    const ticket = await call(c.cookies.owner, "POST", "/tickets", {
      customerId: c.customer.id,
      description: "Split pingando",
    });
    const converted = await call(
      c.cookies.owner,
      "POST",
      `/tickets/${ticket.json().id}/convert/work-order`,
      { serviceId: c.service.id, paymentTerms: { type: "CARD", cardInstallments: 3 } },
    );
    expect(converted.statusCode).toBe(201);
    const fromTicket = converted.json().workOrder as { id: string };
    expect((await billing(c, fromTicket.id)).receivables).toEqual([
      expect.objectContaining({ amountCents: 25000, cardInstallments: 3 }),
    ]);
  });
});

describe("baixa por parcela", () => {
  it("Pendente -> Parcial -> Paga; desfazer volta; clique duplo baixa uma vez; histórico", async () => {
    const c = await company();
    const os = await directOrder(c, 1, {
      type: "INSTALLMENTS",
      count: 2,
      firstDueDate: addDaysToDay(today, 1),
    });
    const [p1, p2] = (await billing(c, os.id)).receivables;

    // Clique duplo na 1ª: uma baixa só.
    const results = await Promise.all([1, 2].map(() => settle(c.cookies.finance, p1!.id)));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await orderStatus(os.id)).paymentStatus).toBe("PARTIAL");
    const paid = (await billing(c, os.id)).receivables[0]!;
    expect(paid).toMatchObject({ status: "PAID", situation: "PAID" });

    const second = await settle(c.cookies.manager, p2!.id, {
      paymentMethod: "BOLETO",
      paidAt: addDaysToDay(today, -1),
      notes: "Pago na lotérica",
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      paidAt: addDaysToDay(today, -1),
      paymentMethod: "BOLETO",
      paidByName: "Gestor Bruno",
      notes: "Pago na lotérica",
    });
    const full = await orderStatus(os.id);
    expect(full.paymentStatus).toBe("PAID");
    expect(full.paidAt).not.toBeNull();

    // Desfazer a baixa: volta para Parcial.
    const undo = await unsettle(c.cookies.owner, p2!.id);
    expect(undo.json()).toMatchObject({ status: "OPEN", paidAt: null, paymentMethod: null });
    expect(await orderStatus(os.id)).toMatchObject({ paymentStatus: "PARTIAL", paidAt: null });
    expect((await unsettle(c.cookies.owner, p2!.id)).statusCode).toBe(409);

    // Data no futuro e forma inválida: 400. Sem forma: 400.
    expect(
      (
        await settle(c.cookies.owner, p2!.id, {
          paymentMethod: "PIX",
          paidAt: addDaysToDay(today, 2),
        })
      ).statusCode,
    ).toBe(400);
    expect((await settle(c.cookies.owner, p2!.id, { paymentMethod: "BITCOIN" })).statusCode).toBe(
      400,
    );
    expect((await settle(c.cookies.owner, p2!.id, {})).statusCode).toBe(400);

    // Histórico da OS registra quem deu baixa.
    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    const payments = detail.events.filter((e: { type: string }) => e.type === "PAYMENT_UPDATED");
    expect(payments.map((e: { userName: string }) => e.userName)).toEqual([
      "Fin Carla",
      "Gestor Bruno",
      "Dona Ana",
    ]);
    expect(payments[1]).toMatchObject({ fromValue: "Parcial", toValue: "Pago" });
  });

  it("marcar Pago pela tela da OS dá baixa em todas as abertas; A receber desfaz", async () => {
    const c = await company();
    const os = await directOrder(c, 1, { type: "DOWN_PAYMENT", downCents: 5000 });
    const res = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      paymentStatus: "PAID",
      paymentMethod: "PIX",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().paymentStatus).toBe("PAID");
    const rows = (await billing(c, os.id)).receivables;
    expect(rows.every((r) => r.status === "PAID")).toBe(true);
    const back = await call(c.cookies.manager, "PATCH", `/work-orders/${os.id}`, {
      paymentStatus: "PENDING",
    });
    expect(back.json().paymentStatus).toBe("PENDING");
  });
});

describe("aditivo, cancelamento e troca da condição", () => {
  const amend = (c: Company, id: string, quantity: number) =>
    call(c.cookies.owner, "PATCH", `/work-orders/${id}`, {
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity, unitPriceCents: 25000 }],
      itemsChangeReason: "Cliente pediu mais um aparelho",
    });

  it("sem nada pago: recalcula as parcelas pela mesma condição (mesmas datas)", async () => {
    const c = await company();
    const first = addDaysToDay(today, 3);
    const os = await directOrder(c, 1, { type: "INSTALLMENTS", count: 3, firstDueDate: first });
    expect((await amend(c, os.id, 2)).statusCode).toBe(200);
    const rows = (await billing(c, os.id)).receivables;
    expect(rows.map((r) => [r.amountCents, r.dueDate])).toEqual([
      [16668, first],
      [16666, addMonthsToDay(first, 1)],
      [16666, addMonthsToDay(first, 2)],
    ]);
  });

  it("com parcela paga: subiu vira ajuste; caiu sai das abertas e o excesso vira crédito", async () => {
    const c = await company();
    const os = await directOrder(c, 2, {
      type: "INSTALLMENTS",
      count: 2,
      firstDueDate: addDaysToDay(today, 3),
    });
    const [p1] = (await billing(c, os.id)).receivables;
    await settle(c.cookies.owner, p1!.id);

    // Subiu R$ 500,00 -> R$ 750,00: ajuste de R$ 250,00.
    expect((await amend(c, os.id, 3)).statusCode).toBe(200);
    let rows = (await billing(c, os.id)).receivables;
    expect(rows.find((r) => r.kind === "ADJUSTMENT")).toMatchObject({
      amountCents: 25000,
      status: "OPEN",
    });
    expect(sum(rows)).toBe(75000);
    expect((await orderStatus(os.id)).paymentStatus).toBe("PARTIAL");

    // Caiu para R$ 100,00... por item: 1 x R$ 100,00 (pago R$ 250,00) -> crédito de R$ 150,00.
    const down = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1, unitPriceCents: 10000 }],
      itemsChangeReason: "Desconto combinado",
    });
    expect(down.statusCode).toBe(200);
    rows = (await billing(c, os.id)).receivables;
    expect(sum(rows)).toBe(10000);
    expect(rows.filter((r) => r.status === "OPEN" && r.amountCents > 0)).toEqual([]);
    expect(rows.find((r) => r.kind === "CREDIT")).toMatchObject({
      amountCents: -15000,
      status: "OPEN",
    });
    // Sem nada positivo em aberto: a OS fica Paga.
    expect((await orderStatus(os.id)).paymentStatus).toBe("PAID");
  });

  it("OS cancelada: as abertas são canceladas, as pagas ficam; desfazer bloqueado", async () => {
    const c = await company();
    const os = await directOrder(c, 1, { type: "DOWN_PAYMENT", downPercent: 50 });
    const [entrada, restante] = (await billing(c, os.id)).receivables;
    await settle(c.cookies.owner, entrada!.id);
    await call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status: "CANCELED" });
    const rows = (await billing(c, os.id)).receivables;
    expect(rows.find((r) => r.id === entrada!.id)!.status).toBe("PAID");
    expect(rows.find((r) => r.id === restante!.id)!.status).toBe("CANCELED");
    expect((await unsettle(c.cookies.owner, entrada!.id)).statusCode).toBe(409);
    expect((await settle(c.cookies.owner, restante!.id)).statusCode).toBe(409);
  });

  it("trocar o cliente da OS leva as cobranças junto (pagas e abertas)", async () => {
    const c = await company();
    const os = await directOrder(c, 2, {
      type: "INSTALLMENTS",
      count: 2,
      firstDueDate: today,
    });
    await settle(c.cookies.owner, (await billing(c, os.id)).receivables[0]!.id);
    const res = await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      customerId: c.other.id,
    });
    expect(res.statusCode).toBe(200);
    const rows = await prisma.receivable.findMany({ where: { workOrderId: os.id } });
    expect(rows.map((r) => r.customerId)).toEqual([c.other.id, c.other.id]);
  });

  it("OS cancelada no meio da troca de condição ou do desfazer: 409 e nada em aberto", async () => {
    const c = await company();
    const os = await directOrder(c);
    const [row] = (await billing(c, os.id)).receivables;
    // As duas ao mesmo tempo, em qualquer ordem: nunca sobra parcela aberta em OS cancelada.
    await Promise.all([
      call(c.cookies.owner, "PUT", `/finance/work-orders/${os.id}/terms`, {
        paymentTerms: { type: "INVOICED", days: 15 },
      }),
      call(c.cookies.owner, "POST", `/work-orders/${os.id}/status`, { status: "CANCELED" }),
    ]);
    const paid = await directOrder(c);
    const [paidRow] = (await billing(c, paid.id)).receivables;
    await settle(c.cookies.owner, paidRow!.id);
    await Promise.all([
      call(c.cookies.owner, "POST", `/work-orders/${paid.id}/status`, { status: "CANCELED" }),
      unsettle(c.cookies.owner, paidRow!.id),
    ]);
    expect(row).toBeDefined();
    for (const id of [os.id, paid.id]) {
      const wo = await prisma.workOrder.findUniqueOrThrow({ where: { id } });
      expect(wo.status).toBe("CANCELED");
      expect(await prisma.receivable.count({ where: { workOrderId: id, status: "OPEN" } })).toBe(0);
    }
  });

  it("troca da condição: livre sem parcela paga; com parcela paga 409", async () => {
    const c = await company();
    const os = await directOrder(c);
    const put = (terms: unknown) =>
      call(c.cookies.finance, "PUT", `/finance/work-orders/${os.id}/terms`, {
        paymentTerms: terms,
      });
    const res = await put({ type: "INSTALLMENTS", count: 5, firstDueDate: today });
    expect(res.statusCode).toBe(200);
    expect(res.json().receivables).toHaveLength(5);
    expect(sum(res.json().receivables)).toBe(25000);
    await settle(c.cookies.owner, res.json().receivables[0].id);
    const locked = await put({ type: "CASH" });
    expect(locked.statusCode).toBe(409);
    expect((await billing(c, os.id)).permissions.canEditTerms).toBe(false);
    const ev = await prisma.workOrderEvent.findFirst({
      where: { workOrderId: os.id, type: "PAYMENT_TERMS_UPDATED" },
    });
    expect(ev).toMatchObject({ fromValue: "À vista", toValue: expect.stringMatching(/5x/) });
  });
});

describe("cobrança avulsa, abas, filtros e cartões", () => {
  it("avulsa: cria, edita, dá baixa e cancela; a da OS não muda de valor", async () => {
    const c = await company();
    const create = await call(c.cookies.finance, "POST", "/finance/receivables", {
      customerId: c.other.id,
      description: "Venda de filtro",
      amountCents: 4590,
      dueDate: addDaysToDay(today, 5),
    });
    expect(create.statusCode).toBe(201);
    const id = create.json().id as string;
    expect(create.json()).toMatchObject({ origin: { type: "MANUAL" }, situation: "OPEN" });
    const edit = await call(c.cookies.finance, "PATCH", `/finance/receivables/${id}`, {
      amountCents: 5000,
      notes: "Com instalação",
    });
    expect(edit.json()).toMatchObject({ amountCents: 5000, notes: "Com instalação" });
    expect(
      (await call(c.cookies.finance, "POST", `/finance/receivables/${id}/cancel`)).statusCode,
    ).toBe(200);
    expect((await settle(c.cookies.finance, id)).statusCode).toBe(409);

    const os = await directOrder(c);
    const [osRow] = (await billing(c, os.id)).receivables;
    const locked = await call(c.cookies.finance, "PATCH", `/finance/receivables/${osRow!.id}`, {
      amountCents: 1,
    });
    expect(locked.statusCode).toBe(409);
    const due = await call(c.cookies.finance, "PATCH", `/finance/receivables/${osRow!.id}`, {
      dueDate: addDaysToDay(today, 7),
    });
    expect(due.json().dueDate).toBe(addDaysToDay(today, 7));
    expect(
      (await call(c.cookies.finance, "POST", `/finance/receivables/${osRow!.id}/cancel`))
        .statusCode,
    ).toBe(409);
  });

  it("abas A vencer / Vencidas / Pagas, filtros e cartões do topo", async () => {
    const c = await company();
    const make = (body: Record<string, unknown>) =>
      call(c.cookies.owner, "POST", "/finance/receivables", {
        customerId: c.customer.id,
        description: "Avulsa",
        amountCents: 10000,
        dueDate: today,
        ...body,
      }).then((r) => r.json() as { id: string });
    const overdue = await make({ dueDate: addDaysToDay(today, -3), description: "Atrasada" });
    const soon = await make({ dueDate: addDaysToDay(today, 10), amountCents: 20000 });
    const far = await make({ dueDate: addDaysToDay(today, 90), amountCents: 30000 });
    const paid = await make({ customerId: c.other.id, amountCents: 5000 });
    await settle(c.cookies.owner, paid.id);
    const os = await directOrder(c); // vence na conclusão (sem data)

    const list = async (q: string) =>
      (await call(c.cookies.owner, "GET", `/finance?${q}`)).json() as {
        data: { id: string; situation: string; origin: { type: string; code: string | null } }[];
        meta: { total: number };
        cards: Record<string, { count: number; totalCents: number }>;
      };
    const upcoming = await list("tab=upcoming");
    // Com data primeiro (mais perto antes); "na conclusão" por último.
    expect(upcoming.data.map((r) => r.id).slice(0, 2)).toEqual([soon.id, far.id]);
    expect(upcoming.data.at(-1)!.origin).toMatchObject({ type: "WORK_ORDER", code: os.code });
    const late = await list("tab=overdue");
    expect(late.data.map((r) => [r.id, r.situation])).toEqual([[overdue.id, "OVERDUE"]]);
    const done = await list("tab=paid");
    expect(done.data.map((r) => r.id)).toEqual([paid.id]);

    // Filtros: origem, cliente, busca e período (no vencimento).
    expect((await list("tab=upcoming&source=WORK_ORDER")).meta.total).toBe(1);
    expect((await list("tab=paid&customerId=" + c.customer.id)).meta.total).toBe(0);
    expect((await list(`tab=upcoming&search=${os.code}`)).data.map((r) => r.id)).toHaveLength(1);
    expect((await list("tab=overdue&search=atrasada")).meta.total).toBe(1);
    const period = await list(`tab=upcoming&from=${today}&to=${addDaysToDay(today, 30)}`);
    expect(period.data.map((r) => r.id)).toEqual([soon.id]);

    // Cartões (a receber no mês depende do dia de hoje; conferimos os outros exatos).
    expect(upcoming.cards.overdue).toEqual({ count: 1, totalCents: 10000 });
    expect(upcoming.cards.receivedMonth).toEqual({ count: 1, totalCents: 5000 });
    expect(upcoming.cards.forecast).toEqual({ count: 1, totalCents: 20000 });
  });
});

describe("permissões, planos e isolamento", () => {
  it("técnico: 403 em tudo; financeiro e gestor dão baixa; Básico funciona", async () => {
    const c = await company();
    const os = await directOrder(c);
    const [row] = (await billing(c, os.id)).receivables;
    expect((await call(c.cookies.tech, "GET", "/finance")).statusCode).toBe(403);
    expect((await call(c.cookies.tech, "GET", `/finance/work-orders/${os.id}`)).statusCode).toBe(
      403,
    );
    expect((await settle(c.cookies.tech, row!.id)).statusCode).toBe(403);
    expect(
      (
        await call(c.cookies.tech, "POST", "/finance/receivables", {
          customerId: c.customer.id,
          description: "x",
          amountCents: 1,
          dueDate: today,
        })
      ).statusCode,
    ).toBe(403);
    for (const cookie of [c.cookies.finance, c.cookies.manager, c.cookies.owner]) {
      const res = await call(cookie, "GET", "/finance");
      expect(res.statusCode).toBe(200);
      expect(res.json().permissions.canWrite).toBe(true);
    }
    expect((await settle(c.cookies.finance, row!.id)).statusCode).toBe(200);
    // O técnico também não marca "Pago" pela OS (nem na OS atribuída a ele).
    const tech = await prisma.technician.findFirstOrThrow({ where: { organizationId: c.org.id } });
    await prisma.workOrder.update({ where: { id: os.id }, data: { technicianId: tech.id } });
    const techPatch = await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      paymentStatus: "PENDING",
    });
    expect(techPatch.statusCode).toBe(403);
    // Nem pela própria OS: sem situação, forma, dia e sem as linhas de pagamento no histórico.
    await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      scheduledDate: today,
    });
    const own = (await call(c.cookies.tech, "GET", `/work-orders/${os.id}`)).json();
    expect([own.paymentStatus, own.paymentMethod, own.paidAt]).toEqual([null, null, null]);
    const types = (body: { events: { type: string }[] }) => body.events.map((e) => e.type);
    expect(types(own)).not.toContain("PAYMENT_UPDATED");
    expect(types(own).length).toBeGreaterThan(0);
    const seen = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(seen.paymentStatus).toBe("PAID");
    expect(types(seen)).toContain("PAYMENT_UPDATED");
    const ownList = (await call(c.cookies.tech, "GET", "/work-orders")).json();
    expect(ownList.data.map((o: { paymentStatus: unknown }) => o.paymentStatus)).toEqual([null]);

    const basic = await company("BASIC");
    const osB = await directOrder(basic);
    const list = await call(basic.cookies.owner, "GET", "/finance");
    expect(list.statusCode).toBe(200);
    expect(list.json().meta.total).toBe(1);
    const [rowB] = (await billing(basic, osB.id)).receivables;
    expect((await settle(basic.cookies.owner, rowB!.id)).statusCode).toBe(200);
    expect((await settle(basic.cookies.finance, rowB!.id)).statusCode).toBe(409);
  });

  it("outra empresa: não vê, não entra nos cartões e não mexe (404)", async () => {
    const a = await company();
    const b = await company();
    const osA = await directOrder(a, 4);
    const [rowA] = (await billing(a, osA.id)).receivables;
    await directOrder(b, 1);
    const listB = (await call(b.cookies.owner, "GET", "/finance")).json();
    expect(listB.meta.total).toBe(1);
    expect(listB.data.map((r: { id: string }) => r.id)).not.toContain(rowA!.id);
    expect((await settle(b.cookies.owner, rowA!.id)).statusCode).toBe(404);
    expect((await unsettle(b.cookies.owner, rowA!.id)).statusCode).toBe(404);
    expect(
      (await call(b.cookies.owner, "PATCH", `/finance/receivables/${rowA!.id}`, { notes: "x" }))
        .statusCode,
    ).toBe(404);
    expect((await call(b.cookies.owner, "GET", `/finance/work-orders/${osA.id}`)).statusCode).toBe(
      404,
    );
    expect(
      (
        await call(b.cookies.owner, "PUT", `/finance/work-orders/${osA.id}/terms`, {
          paymentTerms: { type: "CASH" },
        })
      ).statusCode,
    ).toBe(404);
    // Avulsa com cliente de outra empresa: 400.
    const cross = await call(b.cookies.owner, "POST", "/finance/receivables", {
      customerId: a.customer.id,
      description: "Tentativa",
      amountCents: 100,
      dueDate: today,
    });
    expect(cross.statusCode).toBe(400);
    const still = await prisma.receivable.findUniqueOrThrow({ where: { id: rowA!.id } });
    expect(still.status).toBe("OPEN");
  });
});

describe("painel: atendimentos de hoje (data sem hora)", () => {
  it("conta as OS marcadas para hoje e as atrasadas pelo dia", async () => {
    const c = await company();
    const create = (scheduledDate: string) =>
      call(c.cookies.owner, "POST", "/work-orders", {
        customerId: c.customer.id,
        title: "Visita",
        scheduledDate,
        items: [{ kind: "SERVICE", serviceId: c.service.id, quantity: 1 }],
      });
    expect((await create(today)).statusCode).toBe(201);
    expect((await create("2026-01-10")).statusCode).toBe(201);
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const s = (
      await call(
        c.cookies.owner,
        "GET",
        `/work-orders/summary?from=${from}&to=${to}&utcOffsetMinutes=-180`,
      )
    ).json();
    expect(s).toMatchObject({ upcoming: 1, overdue: 1 });
  });
});
