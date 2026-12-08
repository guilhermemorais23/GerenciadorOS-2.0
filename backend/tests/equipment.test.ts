// Equipamentos (Fase G): cadastro por empresa (EQ-0001), permissões (papel ∩ plano), escopo
// do técnico, vínculo com OS e orçamento, histórico e busca global.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  equipmentDetails,
  formatEquipmentCode,
  parseEquipmentCode,
} from "../src/modules/equipment/equipment-rules.js";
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

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma, "Climatiza Equip");
  await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER", name: "Dona Ana" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Técnico", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Clínica São Lucas" },
  });
  const otherCustomer = await prisma.customer.create({
    data: { organizationId: org.id, type: "PERSON", name: "Padaria Central" },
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
  return { org, owner, tech, customer, otherCustomer, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

async function createEquipment(c: Company, body: Record<string, unknown> = {}) {
  const res = await call(c.cookies.owner, "POST", "/equipment", {
    customerId: c.customer.id,
    name: "Split Hi Wall 12.000 BTUs",
    brand: "LG",
    model: "Dual Inverter",
    serialNumber: "LG12INV-88421",
    location: "Sala 2",
    installedOn: "2025-03-10",
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar equipamento: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; code: string };
}

describe("regras puras", () => {
  it("código EQ-0001 e leitura do código digitado", () => {
    expect(formatEquipmentCode(7)).toBe("EQ-0007");
    expect(formatEquipmentCode(12345)).toBe("EQ-12345");
    expect(parseEquipmentCode("EQ-0007")).toBe(7);
    expect(parseEquipmentCode("eq 7")).toBe(7);
    expect(parseEquipmentCode("7")).toBeNull();
    expect(parseEquipmentCode("EQX")).toBeNull();
  });

  it("resumo de uma linha só com o que foi preenchido", () => {
    expect(
      equipmentDetails({ brand: "LG", model: "Dual", serialNumber: "X1", location: "Sala 2" }),
    ).toBe("LG Dual · Série X1 · Local: Sala 2");
    expect(equipmentDetails({ brand: null, model: null, serialNumber: null, location: null })).toBe(
      "",
    );
  });
});

describe("cadastro", () => {
  it("cria com código sequencial por empresa, edita, arquiva e desarquiva", async () => {
    const a = await company();
    const b = await company();
    const first = await createEquipment(a);
    const second = await createEquipment(a, { name: "Freezer horizontal", serialNumber: null });
    const otherOrg = await createEquipment(b);
    expect(first.code).toBe("EQ-0001");
    expect(second.code).toBe("EQ-0002");
    // Cada empresa tem a sua sequência.
    expect(otherOrg.code).toBe("EQ-0001");

    const edited = await call(a.cookies.manager, "PATCH", `/equipment/${first.id}`, {
      status: "MAINTENANCE",
      warrantyUntil: "2027-03-10",
      location: "",
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({
      status: "MAINTENANCE",
      warrantyUntil: "2027-03-10",
      location: null,
    });

    const archived = await call(a.cookies.owner, "POST", `/equipment/${first.id}/archive`);
    expect(archived.json().archivedAt).not.toBeNull();
    const active = (await call(a.cookies.owner, "GET", "/equipment")).json();
    expect(active.data.map((e: { id: string }) => e.id)).toEqual([second.id]);
    const arch = (await call(a.cookies.owner, "GET", "/equipment?status=archived")).json();
    expect(arch.data.map((e: { id: string }) => e.id)).toEqual([first.id]);
    await call(a.cookies.owner, "POST", `/equipment/${first.id}/unarchive`);
    expect((await call(a.cookies.owner, "GET", "/equipment")).json().meta.total).toBe(2);
  });

  it("valida: cliente obrigatório e da empresa, garantia depois da instalação, situação", async () => {
    const a = await company();
    const b = await company();
    const noCustomer = await call(a.cookies.owner, "POST", "/equipment", { name: "Split" });
    expect(noCustomer.statusCode).toBe(400);
    const foreign = await call(a.cookies.owner, "POST", "/equipment", {
      customerId: b.customer.id,
      name: "Split",
    });
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json().error.details[0].path).toBe("customerId");
    const dates = await call(a.cookies.owner, "POST", "/equipment", {
      customerId: a.customer.id,
      name: "Split",
      installedOn: "2026-05-01",
      warrantyUntil: "2026-04-01",
    });
    expect(dates.statusCode).toBe(400);
    const status = await call(a.cookies.owner, "POST", "/equipment", {
      customerId: a.customer.id,
      name: "Split",
      status: "QUEBRADO",
    });
    expect(status.statusCode).toBe(400);
  });

  it("lista com busca (código, série, modelo, cliente) e filtros de cliente e situação", async () => {
    const a = await company();
    const split = await createEquipment(a);
    const freezer = await createEquipment(a, {
      customerId: a.otherCustomer.id,
      name: "Freezer",
      brand: "Consul",
      model: "CHB53",
      serialNumber: "CS-539009",
      status: "INACTIVE",
    });
    const ids = async (query: string) =>
      (await call(a.cookies.owner, "GET", `/equipment?${query}`))
        .json()
        .data.map((e: { id: string }) => e.id);
    expect(await ids("search=EQ-0002")).toEqual([freezer.id]);
    expect(await ids("search=539009")).toEqual([freezer.id]);
    expect(await ids("search=Dual")).toEqual([split.id]);
    expect(await ids("search=Padaria")).toEqual([freezer.id]);
    expect(await ids(`customerId=${a.customer.id}`)).toEqual([split.id]);
    expect(await ids("situation=INACTIVE")).toEqual([freezer.id]);
  });

  it("não troca o cliente de um equipamento que já tem OS (409)", async () => {
    const a = await company();
    const eq = await createEquipment(a);
    const free = await call(a.cookies.owner, "PATCH", `/equipment/${eq.id}`, {
      customerId: a.otherCustomer.id,
    });
    expect(free.statusCode).toBe(200);
    await call(a.cookies.owner, "PATCH", `/equipment/${eq.id}`, { customerId: a.customer.id });
    const os = await call(a.cookies.owner, "POST", "/work-orders", {
      customerId: a.customer.id,
      title: "Limpeza",
      items: [{ kind: "SERVICE", serviceId: a.service.id, quantity: 1 }],
      equipmentIds: [eq.id],
    });
    expect(os.statusCode).toBe(201);
    const blocked = await call(a.cookies.owner, "PATCH", `/equipment/${eq.id}`, {
      customerId: a.otherCustomer.id,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("EQUIPMENT_IN_USE");
  });
});

describe("permissões e escopo", () => {
  it("outra empresa não vê nem edita (404); financeiro não acessa (403)", async () => {
    const a = await company();
    const b = await company();
    const eq = await createEquipment(a);
    expect((await call(b.cookies.owner, "GET", `/equipment/${eq.id}`)).statusCode).toBe(404);
    expect(
      (await call(b.cookies.owner, "PATCH", `/equipment/${eq.id}`, { name: "Invadido" }))
        .statusCode,
    ).toBe(404);
    expect((await call(b.cookies.owner, "GET", "/equipment")).json().meta.total).toBe(0);
    // Financeiro não tem equipment:read.
    expect((await call(a.cookies.finance, "GET", "/equipment")).statusCode).toBe(403);
  });

  it("plano Básico também tem equipamentos (o dono cadastra)", async () => {
    const basic = await company("BASIC");
    const eq = await createEquipment(basic);
    expect(eq.code).toBe("EQ-0001");
  });

  it("técnico vê só os equipamentos das OS dele, sem observações, e não edita", async () => {
    const a = await company();
    const mine = await createEquipment(a, { notes: "Cliente exigente" });
    const others = await createEquipment(a, { name: "Outro split" });
    const os = await call(a.cookies.owner, "POST", "/work-orders", {
      customerId: a.customer.id,
      title: "Limpeza",
      technicianId: a.tech.id,
      items: [{ kind: "SERVICE", serviceId: a.service.id, quantity: 1 }],
      equipmentIds: [mine.id],
    });
    expect(os.statusCode).toBe(201);
    const list = (await call(a.cookies.tech, "GET", "/equipment")).json();
    expect(list.data.map((e: { id: string }) => e.id)).toEqual([mine.id]);
    expect(list.data[0].notes).toBeUndefined();
    const detail = await call(a.cookies.tech, "GET", `/equipment/${mine.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().notes).toBeUndefined();
    expect(detail.json().history).toHaveLength(1);
    // Técnico não vê contratos no detalhe.
    expect(detail.json().contracts).toEqual([]);
    expect((await call(a.cookies.tech, "GET", `/equipment/${others.id}`)).statusCode).toBe(404);
    expect(
      (await call(a.cookies.tech, "PATCH", `/equipment/${mine.id}`, { name: "Mudado" })).statusCode,
    ).toBe(403);
    expect(
      (await call(a.cookies.tech, "POST", "/equipment", { customerId: a.customer.id, name: "X" }))
        .statusCode,
    ).toBe(403);
  });
});

describe("vínculo com OS e orçamento", () => {
  it("OS: marca equipamentos do cliente; recusa de outro cliente, de outra empresa ou arquivado", async () => {
    const a = await company();
    const b = await company();
    const eq1 = await createEquipment(a);
    const eq2 = await createEquipment(a, { name: "Split quarto" });
    const otherCustomers = await createEquipment(a, { customerId: a.otherCustomer.id });
    const foreign = await createEquipment(b);
    const base = {
      customerId: a.customer.id,
      title: "Preventiva",
      items: [{ kind: "SERVICE", serviceId: a.service.id, quantity: 1 }],
    };
    for (const bad of [otherCustomers.id, foreign.id]) {
      const res = await call(a.cookies.owner, "POST", "/work-orders", {
        ...base,
        equipmentIds: [bad],
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details[0].path).toBe("equipmentIds");
    }
    const created = await call(a.cookies.owner, "POST", "/work-orders", {
      ...base,
      equipmentIds: [eq2.id, eq1.id, eq1.id],
    });
    expect(created.statusCode).toBe(201);
    const os = created.json();
    // Ordem pelo código e sem repetir.
    expect(os.equipment.map((e: { code: string }) => e.code)).toEqual(["EQ-0001", "EQ-0002"]);
    expect(os.equipment[0]).toMatchObject({ brand: "LG", serialNumber: "LG12INV-88421" });

    // Arquivado depois continua na OS ao editar outra coisa; novo arquivado não entra.
    await call(a.cookies.owner, "POST", `/equipment/${eq1.id}/archive`);
    const keep = await call(a.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      title: "Preventiva 2",
      equipmentIds: [eq1.id, eq2.id],
    });
    expect(keep.statusCode).toBe(200);
    expect(keep.json().equipment).toHaveLength(2);
    // Tira um.
    const removed = await call(a.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      equipmentIds: [eq2.id],
    });
    expect(removed.json().equipment.map((e: { id: string }) => e.id)).toEqual([eq2.id]);
    // Arquivado não volta.
    const readd = await call(a.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      equipmentIds: [eq1.id, eq2.id],
    });
    expect(readd.statusCode).toBe(400);
    // Trocar o cliente sem mandar a lista limpa os equipamentos do cliente anterior.
    const swapped = await call(a.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      customerId: a.otherCustomer.id,
    });
    expect(swapped.json().equipment).toEqual([]);
    // Técnico não mexe nos equipamentos da OS.
    const techOs = await call(a.cookies.owner, "POST", "/work-orders", {
      ...base,
      technicianId: a.tech.id,
    });
    const techTry = await call(a.cookies.tech, "PATCH", `/work-orders/${techOs.json().id}`, {
      equipmentIds: [eq2.id],
    });
    expect(techTry.statusCode).toBe(403);
  });

  it("orçamento guarda os equipamentos e a aprovação leva para a OS; histórico do equipamento", async () => {
    const a = await company();
    const eq = await createEquipment(a);
    const quote = await call(a.cookies.owner, "POST", "/quotes", {
      customerId: a.customer.id,
      items: [{ kind: "SERVICE", serviceId: a.service.id, quantity: 1 }],
      equipmentIds: [eq.id],
    });
    expect(quote.statusCode).toBe(201);
    expect(quote.json().equipment.map((e: { id: string }) => e.id)).toEqual([eq.id]);
    const approved = await call(a.cookies.owner, "POST", `/quotes/${quote.json().id}/approve`, {});
    expect(approved.statusCode).toBe(200);
    const osId = approved.json().workOrder.id;
    const os = (await call(a.cookies.owner, "GET", `/work-orders/${osId}`)).json();
    expect(os.equipment.map((e: { id: string }) => e.id)).toEqual([eq.id]);

    // Conclui: o detail do equipamento mostra a OS no histórico e a última manutenção.
    for (const status of ["IN_PROGRESS", "COMPLETED"]) {
      const r = await call(a.cookies.owner, "POST", `/work-orders/${osId}/status`, { status });
      expect(r.statusCode).toBe(200);
    }
    const detail = (await call(a.cookies.owner, "GET", `/equipment/${eq.id}`)).json();
    expect(detail.workOrderCount).toBe(1);
    expect(detail.history[0]).toMatchObject({ id: osId, status: "COMPLETED" });
    expect(detail.lastMaintenanceAt).not.toBeNull();
    const list = (await call(a.cookies.owner, "GET", "/equipment")).json();
    expect(list.data[0]).toMatchObject({ workOrderCount: 1 });
    expect(list.data[0].lastMaintenanceAt).not.toBeNull();
  });
});

describe("busca global", () => {
  it("acha por código, série e modelo; técnico só os dele; sem permissão o grupo não vem", async () => {
    const a = await company();
    const eq = await createEquipment(a);
    const group = async (cookie: string, q: string) => {
      const res = await call(cookie, "GET", `/search?q=${encodeURIComponent(q)}`);
      expect(res.statusCode).toBe(200);
      return res.json().groups.find((g: { key: string }) => g.key === "equipment");
    };
    for (const q of ["EQ-0001", "88421", "Dual Inverter"]) {
      const g = await group(a.cookies.owner, q);
      expect(
        g.items.map((i: { id: string }) => i.id),
        q,
      ).toEqual([eq.id]);
      expect(g.items[0]).toMatchObject({ code: "EQ-0001", href: `/equipamentos/${eq.id}` });
    }
    // Técnico sem OS com o equipamento: grupo existe (tem equipment:read) mas vazio.
    expect((await group(a.cookies.tech, "88421")).items).toEqual([]);
    // Financeiro não tem equipment:read: o grupo nem aparece.
    expect(await group(a.cookies.finance, "88421")).toBeUndefined();
  });
});
