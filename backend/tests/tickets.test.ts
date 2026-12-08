// Chamados (Etapa 5): registro rápido (cliente do cadastro ou avulso), ordem por urgência,
// abas com contadores, histórico, aviso de urgente, conversões idempotentes, permissões
// (papel ∩ plano), escopo por empresa e busca global.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  formatTicketNumber,
  parseTicketNumber,
  titleFromDescription,
  urgencyRank,
} from "../src/modules/tickets/ticket-rules.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

describe("regras puras", () => {
  it("código CH-0001, urgência e título", () => {
    expect(formatTicketNumber(4)).toBe("CH-0004");
    expect(parseTicketNumber("ch-4")).toBe(4);
    expect(parseTicketNumber("4")).toBeNull();
    expect(urgencyRank("URGENT")).toBeLessThan(urgencyRank("HIGH"));
    expect(urgencyRank("NORMAL")).toBeLessThan(urgencyRank("LOW"));
    expect(titleFromDescription("Ar pingando\nna sala")).toBe("Ar pingando");
    expect(titleFromDescription("x".repeat(200))).toHaveLength(120);
  });
});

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

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma, "Climatiza Chamados");
  await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER", name: "Gil" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const customer = await prisma.customer.create({
    data: {
      organizationId: org.id,
      type: "PERSON",
      name: "Padaria Central",
      address: "Av. Brasil, 15",
      city: "Recife",
    },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Visita técnica", basePriceCents: 9000 },
  });
  const equipment = await prisma.equipment.create({
    data: { organizationId: org.id, code: 1, customerId: customer.id, name: "Freezer" },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, owner, manager, customer, service, equipment, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

async function ticket(c: Company, body: Record<string, unknown> = {}, cookie = c.cookies.owner) {
  const res = await call(cookie, "POST", "/tickets", {
    customerId: c.customer.id,
    description: "Freezer não gela desde ontem",
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar chamado: ${res.statusCode} ${res.body}`);
  return res.json();
}

describe("equipamento do chamado", () => {
  it("não troca o cliente de um equipamento que está num chamado (409)", async () => {
    const c = await company();
    await ticket(c, { equipmentId: c.equipment.id });
    const other = await prisma.customer.create({
      data: { organizationId: c.org.id, type: "PERSON", name: "Outro cliente" },
    });
    const res = await call(c.cookies.owner, "PATCH", `/equipment/${c.equipment.id}`, {
      customerId: other.id,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("EQUIPMENT_IN_USE");
  });
});

describe("registro e lista", () => {
  it("cria CH-0001 com cliente do cadastro (endereço do cadastro), equipamento e histórico", async () => {
    const c = await company();
    const t = await ticket(c, { equipmentId: c.equipment.id, channel: "WHATSAPP" });
    expect(t).toMatchObject({
      code: "CH-0001",
      status: "NEW",
      urgency: "NORMAL",
      channel: "WHATSAPP",
      requesterName: "Padaria Central",
      address: "Av. Brasil, 15 — Recife",
      equipment: { code: "EQ-0001" },
    });
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({ type: "CREATED", toValue: "NEW", userName: "Dona Ana" });
    const other = await company();
    expect((await ticket(other)).code).toBe("CH-0001");
  });

  it("cliente avulso: nome e telefone; depois liga ao cadastro; converter exige cadastro", async () => {
    const c = await company();
    const t = await ticket(c, {
      customerId: null,
      contactName: "Seu Zé da esquina",
      contactPhone: "(81) 99999-1234",
    });
    expect(t).toMatchObject({
      customerId: null,
      contactName: "Seu Zé da esquina",
      contactPhone: "81999991234",
      requesterName: "Seu Zé da esquina",
      permissions: { needsCustomer: true },
    });
    // Sem cliente nem nome: recusado.
    const empty = await call(c.cookies.owner, "POST", "/tickets", { description: "Ar quebrou" });
    expect(empty.statusCode).toBe(400);
    // Equipamento exige cliente do cadastro.
    const eq = await call(c.cookies.owner, "POST", "/tickets", {
      contactName: "Zé",
      description: "Ar quebrou",
      equipmentId: c.equipment.id,
    });
    expect(eq.statusCode).toBe(400);
    const blocked = await call(c.cookies.owner, "POST", `/tickets/${t.id}/convert/quote`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("TICKET_NEEDS_CUSTOMER");
    // "Cadastrar cliente": o cliente novo é ligado ao chamado.
    const newCustomer = await prisma.customer.create({
      data: { organizationId: c.org.id, type: "PERSON", name: "José Silva", city: "Olinda" },
    });
    const linked = await call(c.cookies.owner, "PATCH", `/tickets/${t.id}`, {
      customerId: newCustomer.id,
    });
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({
      customerId: newCustomer.id,
      contactName: null,
      requesterName: "José Silva",
      address: "Olinda",
    });
    expect(linked.json().events.at(-1).note).toContain("José Silva");
  });

  it("ordem por urgência e depois pelo mais antigo; abas com contadores; busca", async () => {
    const c = await company();
    const low = await ticket(c, { urgency: "LOW", description: "Barulho leve" });
    const normal1 = await ticket(c, { urgency: "NORMAL", description: "Pingando" });
    const urgent = await ticket(c, { urgency: "URGENT", description: "Câmara fria parou" });
    const normal2 = await ticket(c, { urgency: "NORMAL", description: "Controle sumiu" });
    const high = await ticket(c, { urgency: "HIGH", description: "Não liga" });
    await call(c.cookies.owner, "POST", `/tickets/${normal2.id}/status`, { status: "ANALYZING" });
    await call(c.cookies.owner, "POST", `/tickets/${low.id}/cancel`, {
      reason: "Resolvido sozinho",
    });

    const all = (await call(c.cookies.owner, "GET", "/tickets")).json();
    expect(all.data.map((t: { id: string }) => t.id)).toEqual([
      urgent.id,
      high.id,
      normal1.id,
      normal2.id,
      low.id,
    ]);
    expect(all.counts).toEqual({ NEW: 3, ANALYZING: 1, CONVERTED: 0, CANCELED: 1 });
    const news = (await call(c.cookies.owner, "GET", "/tickets?status=NEW")).json();
    expect(news.data.map((t: { id: string }) => t.id)).toEqual([urgent.id, high.id, normal1.id]);
    const search = (await call(c.cookies.owner, "GET", "/tickets?search=CH-0003")).json();
    expect(search.data.map((t: { id: string }) => t.id)).toEqual([urgent.id]);
    const byText = (await call(c.cookies.owner, "GET", "/tickets?search=câmara")).json();
    expect(byText.data.map((t: { id: string }) => t.id)).toEqual([urgent.id]);

    // Histórico: mudança de situação e cancelamento com motivo.
    const analyzed = (await call(c.cookies.owner, "GET", `/tickets/${normal2.id}`)).json();
    expect(analyzed.events.at(-1)).toMatchObject({
      type: "STATUS_CHANGED",
      fromValue: "NEW",
      toValue: "ANALYZING",
    });
    const canceled = (await call(c.cookies.owner, "GET", `/tickets/${low.id}`)).json();
    expect(canceled).toMatchObject({ status: "CANCELED", cancelReason: "Resolvido sozinho" });
    // Cancelado não muda mais.
    expect(
      (await call(c.cookies.owner, "PATCH", `/tickets/${low.id}`, { description: "Outra coisa" }))
        .statusCode,
    ).toBe(409);
  });

  it("chamado Urgente avisa a gestão no sino (menos quem registrou); normal não avisa", async () => {
    const c = await company();
    const t = await ticket(c, { urgency: "URGENT" }, c.cookies.manager);
    await ticket(c, { urgency: "HIGH" });
    const notices = await prisma.notification.findMany({
      where: { organizationId: c.org.id, type: "TICKET_URGENT" },
    });
    expect(notices.map((n) => n.userId)).toEqual([c.owner.id]);
    expect(notices[0]).toMatchObject({ ticketId: t.id, level: "ERROR" });
    expect(notices[0]!.title).toBe("Chamado urgente CH-0001");
    const bell = (await call(c.cookies.owner, "GET", "/notifications")).json();
    expect(bell.items[0]).toMatchObject({ type: "TICKET_URGENT", ticketId: t.id });
  });
});

describe("conversões", () => {
  it("virar orçamento: rascunho com cliente, endereço, equipamento e descrição; idempotente", async () => {
    const c = await company();
    const t = await ticket(c, { equipmentId: c.equipment.id });
    const [a, b] = await Promise.all([
      call(c.cookies.owner, "POST", `/tickets/${t.id}/convert/quote`),
      call(c.cookies.manager, "POST", `/tickets/${t.id}/convert/quote`),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201]);
    expect(a.json().quote.id).toBe(b.json().quote.id);
    expect(await prisma.quote.count({ where: { organizationId: c.org.id } })).toBe(1);
    const quote = (await call(c.cookies.owner, "GET", `/quotes/${a.json().quote.id}`)).json();
    expect(quote).toMatchObject({
      status: "DRAFT",
      address: "Av. Brasil, 15 — Recife",
      customer: { id: c.customer.id },
      ticket: { id: t.id, code: "CH-0001" },
    });
    expect(quote.notes).toContain("Freezer não gela");
    expect(quote.equipment.map((e: { id: string }) => e.id)).toEqual([c.equipment.id]);
    const after = (await call(c.cookies.owner, "GET", `/tickets/${t.id}`)).json();
    expect(after).toMatchObject({ status: "CONVERTED", quote: { id: quote.id } });
    expect(after.events.at(-1)).toMatchObject({ type: "CONVERTED", note: quote.code });
    // Já virou orçamento: virar OS dá 409 (um ou outro).
    const os = await call(c.cookies.owner, "POST", `/tickets/${t.id}/convert/work-order`);
    expect(os.statusCode).toBe(409);
  });

  it("virar OS: OS direta aprovada com prioridade da urgência; com serviço vira item; idempotente", async () => {
    const c = await company();
    const t = await ticket(c, { urgency: "URGENT", equipmentId: c.equipment.id });
    const [a, b] = await Promise.all([
      call(c.cookies.owner, "POST", `/tickets/${t.id}/convert/work-order`, {
        serviceId: c.service.id,
      }),
      call(c.cookies.owner, "POST", `/tickets/${t.id}/convert/work-order`, {
        serviceId: c.service.id,
      }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201]);
    expect(a.json().workOrder.id).toBe(b.json().workOrder.id);
    expect(await prisma.workOrder.count({ where: { organizationId: c.org.id } })).toBe(1);
    const os = (await call(c.cookies.owner, "GET", `/work-orders/${a.json().workOrder.id}`)).json();
    expect(os).toMatchObject({
      status: "OPEN",
      quoteStatus: "APPROVED",
      priority: "URGENT",
      title: "Freezer não gela desde ontem",
      address: "Av. Brasil, 15 — Recife",
      totalCents: 9000,
      ticket: { id: t.id, code: "CH-0001" },
    });
    expect(os.items).toHaveLength(1);
    expect(os.equipment.map((e: { id: string }) => e.id)).toEqual([c.equipment.id]);
    // Sem serviço: OS sem itens (a gestão inclui depois).
    const t2 = await ticket(c);
    const bare = await call(c.cookies.owner, "POST", `/tickets/${t2.id}/convert/work-order`, {});
    expect(bare.statusCode).toBe(201);
    const bareOs = (
      await call(c.cookies.owner, "GET", `/work-orders/${bare.json().workOrder.id}`)
    ).json();
    expect(bareOs.items).toEqual([]);
    expect(bareOs.totalCents).toBe(0);
  });
});

describe("permissões e escopo", () => {
  it("técnico e financeiro: 403 na API; outra empresa: 404; Básico e Equipe têm", async () => {
    const c = await company();
    const t = await ticket(c);
    for (const cookie of [c.cookies.tech, c.cookies.finance]) {
      expect((await call(cookie, "GET", "/tickets")).statusCode).toBe(403);
      expect((await call(cookie, "GET", `/tickets/${t.id}`)).statusCode).toBe(403);
      expect(
        (await call(cookie, "POST", "/tickets", { contactName: "X Y", description: "abc" }))
          .statusCode,
      ).toBe(403);
    }
    const other = await company();
    expect((await call(other.cookies.owner, "GET", `/tickets/${t.id}`)).statusCode).toBe(404);
    expect(
      (await call(other.cookies.owner, "POST", `/tickets/${t.id}/convert/quote`)).statusCode,
    ).toBe(404);
    // Cliente e equipamento de outra empresa não entram.
    const foreign = await call(other.cookies.owner, "POST", "/tickets", {
      customerId: c.customer.id,
      description: "Invasão",
    });
    expect(foreign.statusCode).toBe(400);
    const basic = await company("BASIC");
    expect((await ticket(basic)).code).toBe("CH-0001");
    // OS/orçamento não mostram o chamado para quem não vê chamados (técnico).
  });

  it("busca global acha por código e cliente (avulso também); técnico não tem o grupo", async () => {
    const c = await company();
    const t = await ticket(c);
    const loose = await ticket(c, { customerId: null, contactName: "Dona Marlene" });
    const group = async (cookie: string, q: string) =>
      (await call(cookie, "GET", `/search?q=${encodeURIComponent(q)}`))
        .json()
        .groups.find((g: { key: string }) => g.key === "tickets");
    expect(
      (await group(c.cookies.owner, "CH-0001")).items.map((i: { id: string }) => i.id),
    ).toEqual([t.id]);
    expect((await group(c.cookies.owner, "marlene")).items[0]).toMatchObject({
      id: loose.id,
      code: "CH-0002",
      href: `/chamados/${loose.id}`,
    });
    expect(await group(c.cookies.tech, "CH-0001")).toBeUndefined();
  });
});
