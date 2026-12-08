// Contratos de manutenção (Fase G): regras puras (situação, calendário e próxima preventiva),
// permissões (papel ∩ plano), escopo por empresa e o "Gerar OS" idempotente.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import {
  addDays,
  addMonths,
  contractMonths,
  contractSituation,
  formatContractNumber,
  isPreventiveDue,
  nextPreventive,
  parseContractNumber,
  preventiveSchedule,
} from "../src/modules/contracts/contract-rules.js";
import { localDayKey } from "../src/shared/day.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

describe("regras puras", () => {
  it("código CT-0001", () => {
    expect(formatContractNumber(3)).toBe("CT-0003");
    expect(parseContractNumber("ct-0003")).toBe(3);
    expect(parseContractNumber("CT 3")).toBe(3);
    expect(parseContractNumber("3")).toBeNull();
  });

  it("soma de meses não escorrega o dia (31/01 -> 28/02 -> 31/03)", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("situação: ativo, vencendo (30 dias ou menos), vencido e cancelado", () => {
    const today = "2026-12-07";
    expect(contractSituation({ endDate: "2027-06-30", canceledAt: null }, today)).toBe("ACTIVE");
    expect(contractSituation({ endDate: "2027-01-07", canceledAt: null }, today)).toBe("ACTIVE");
    expect(contractSituation({ endDate: "2027-01-06", canceledAt: null }, today)).toBe("EXPIRING");
    expect(contractSituation({ endDate: "2026-12-07", canceledAt: null }, today)).toBe("EXPIRING");
    expect(contractSituation({ endDate: "2026-12-06", canceledAt: null }, today)).toBe("EXPIRED");
    expect(contractSituation({ endDate: "2027-06-30", canceledAt: new Date() }, today)).toBe(
      "CANCELED",
    );
  });

  it("calendário e próxima preventiva pela periodicidade e pela última gerada", () => {
    const c = {
      startDate: "2026-01-10",
      endDate: "2026-12-31",
      frequency: "QUARTERLY" as const,
      canceledAt: null,
    };
    expect(preventiveSchedule(c)).toEqual(["2026-01-10", "2026-04-10", "2026-07-10", "2026-10-10"]);
    expect(nextPreventive(c, null)).toBe("2026-01-10");
    expect(nextPreventive(c, "2026-01-10")).toBe("2026-04-10");
    expect(nextPreventive(c, "2026-10-10")).toBeNull(); // acabou a vigência
    expect(nextPreventive({ ...c, canceledAt: new Date() }, null)).toBeNull();
    const yearly = { ...c, frequency: "ANNUAL" as const, endDate: "2028-01-09" };
    expect(preventiveSchedule(yearly)).toEqual(["2026-01-10", "2027-01-10"]);
  });

  it("a gerar: vencida ou nos próximos 7 dias, só com contrato vigente", () => {
    const today = "2026-12-07";
    expect(isPreventiveDue("2026-11-01", "ACTIVE", today)).toBe(true);
    expect(isPreventiveDue("2026-12-14", "EXPIRING", today)).toBe(true);
    expect(isPreventiveDue("2026-12-15", "ACTIVE", today)).toBe(false);
    expect(isPreventiveDue("2026-11-01", "EXPIRED", today)).toBe(false);
    expect(isPreventiveDue("2026-11-01", "CANCELED", today)).toBe(false);
    expect(isPreventiveDue(null, "ACTIVE", today)).toBe(false);
  });

  it("meses da vigência para o total do contrato", () => {
    expect(contractMonths("2026-01-01", "2026-12-31")).toBe(12);
    expect(contractMonths("2026-01-15", "2027-01-14")).toBe(12);
    expect(contractMonths("2026-01-01", "2026-01-20")).toBe(1);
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

const today = localDayKey(new Date());

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma, "Climatiza Contratos");
  await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const customer = await prisma.customer.create({
    data: {
      organizationId: org.id,
      type: "COMPANY",
      name: "Mercado Bom Preço",
      address: "Rua das Flores, 10",
      city: "Recife",
    },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Preventiva de split", basePriceCents: 25000 },
  });
  const equipment = await prisma.equipment.create({
    data: { organizationId: org.id, code: 1, customerId: customer.id, name: "Split 18.000" },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, customer, service, equipment, cookies, techUser };
}
type Company = Awaited<ReturnType<typeof company>>;

/** Contrato mensal começando `startOffset` dias a partir de hoje, por 1 ano. */
async function createContract(c: Company, body: Record<string, unknown> = {}, startOffset = -45) {
  const startDate = addDays(today, startOffset);
  const res = await call(c.cookies.owner, "POST", "/contracts", {
    customerId: c.customer.id,
    title: "Manutenção preventiva",
    startDate,
    endDate: addDays(addMonths(startDate, 12), -1),
    monthlyCents: 35000,
    frequency: "MONTHLY",
    serviceId: c.service.id,
    equipmentIds: [c.equipment.id],
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`criar contrato: ${res.statusCode} ${res.body}`);
  return res.json();
}

describe("cadastro e situação", () => {
  it("cria CT-0001 por empresa, com total, situação e próxima preventiva", async () => {
    const a = await company();
    const contract = await createContract(a);
    expect(contract).toMatchObject({
      code: "CT-0001",
      situation: "ACTIVE",
      months: 12,
      totalCents: 12 * 35000,
      lastPreventive: null,
      nextPreventive: addDays(today, -45),
      preventiveDue: true,
      equipmentCount: 1,
    });
    expect(contract.equipment[0].code).toBe("EQ-0001");
    expect(contract.customer.address).toBe("Rua das Flores, 10 — Recife");
    const second = await createContract(a);
    expect(second.code).toBe("CT-0002");
    const b = await company();
    expect((await createContract(b)).code).toBe("CT-0001");
  });

  it("valida vigência, serviço e equipamentos do cliente", async () => {
    const a = await company();
    const b = await company();
    const base = {
      customerId: a.customer.id,
      title: "Preventiva",
      startDate: "2027-01-10",
      endDate: "2027-01-01",
      monthlyCents: 1000,
      frequency: "MONTHLY",
      serviceId: a.service.id,
    };
    expect((await call(a.cookies.owner, "POST", "/contracts", base)).statusCode).toBe(400);
    const tooLong = await call(a.cookies.owner, "POST", "/contracts", {
      ...base,
      endDate: "2038-01-10",
    });
    expect(tooLong.statusCode).toBe(400);
    const foreignService = await call(a.cookies.owner, "POST", "/contracts", {
      ...base,
      endDate: "2027-12-31",
      serviceId: b.service.id,
    });
    expect(foreignService.json().error.details[0].path).toBe("serviceId");
    const foreignEquipment = await call(a.cookies.owner, "POST", "/contracts", {
      ...base,
      endDate: "2027-12-31",
      equipmentIds: [b.equipment.id],
    });
    expect(foreignEquipment.json().error.details[0].path).toBe("equipmentIds");
  });

  it("filtros por situação e cancelamento com motivo (cancelado não edita nem gera)", async () => {
    const a = await company();
    const active = await createContract(a);
    const expiring = await createContract(a, { endDate: addDays(today, 10) });
    const expired = await createContract(a, { endDate: addDays(today, -1) });
    expect(expiring.situation).toBe("EXPIRING");
    expect(expired.situation).toBe("EXPIRED");
    const ids = async (situation: string) =>
      (await call(a.cookies.owner, "GET", `/contracts?situation=${situation}`))
        .json()
        .data.map((c: { id: string }) => c.id);
    expect(await ids("ACTIVE")).toEqual([active.id]);
    expect(await ids("EXPIRING")).toEqual([expiring.id]);
    expect(await ids("EXPIRED")).toEqual([expired.id]);

    expect(
      (await call(a.cookies.owner, "POST", `/contracts/${active.id}/cancel`, {})).statusCode,
    ).toBe(400);
    const canceled = await call(a.cookies.manager, "POST", `/contracts/${active.id}/cancel`, {
      reason: "Cliente encerrou a loja",
    });
    expect(canceled.statusCode).toBe(200);
    expect(canceled.json()).toMatchObject({
      situation: "CANCELED",
      cancelReason: "Cliente encerrou a loja",
      nextPreventive: null,
      preventiveDue: false,
    });
    expect(await ids("CANCELED")).toEqual([active.id]);
    const edit = await call(a.cookies.owner, "PATCH", `/contracts/${active.id}`, { title: "X Y" });
    expect(edit.statusCode).toBe(409);
    const gen = await call(a.cookies.owner, "POST", `/contracts/${active.id}/generate`, {
      period: active.nextPreventive,
    });
    expect(gen.statusCode).toBe(409);
  });
});

describe("permissões e escopo", () => {
  it("técnico e financeiro não veem contratos (403); outra empresa = 404", async () => {
    const a = await company();
    const b = await company();
    const contract = await createContract(a);
    expect((await call(a.cookies.tech, "GET", "/contracts")).statusCode).toBe(403);
    expect((await call(a.cookies.tech, "GET", `/contracts/${contract.id}`)).statusCode).toBe(403);
    expect((await call(a.cookies.finance, "GET", "/contracts")).statusCode).toBe(403);
    expect((await call(b.cookies.owner, "GET", `/contracts/${contract.id}`)).statusCode).toBe(404);
    expect(
      (
        await call(b.cookies.owner, "POST", `/contracts/${contract.id}/generate`, {
          period: contract.nextPreventive,
        })
      ).statusCode,
    ).toBe(404);
    expect((await call(b.cookies.owner, "GET", "/contracts")).json().meta.total).toBe(0);
  });

  it("detalhe da OS e do equipamento só mostram o contrato para quem vê contratos", async () => {
    const a = await company();
    const contract = await createContract(a);
    const gen = await call(a.cookies.owner, "POST", `/contracts/${contract.id}/generate`, {
      period: contract.nextPreventive,
    });
    const osId = gen.json().workOrder.id as string;
    const tech0 = await prisma.technician.create({
      data: { organizationId: a.org.id, name: "Carlos", userId: a.techUser.id },
    });
    await prisma.workOrder.update({ where: { id: osId }, data: { technicianId: tech0.id } });
    const owner = (await call(a.cookies.owner, "GET", `/work-orders/${osId}`)).json();
    expect(owner.contract.code).toBe("CT-0001");
    const finance = (await call(a.cookies.finance, "GET", `/work-orders/${osId}`)).json();
    expect(finance.contract).toBeNull();
    const tech = (await call(a.cookies.tech, "GET", `/work-orders/${osId}`)).json();
    expect(tech.contract).toBeNull();
    const eq = (await call(a.cookies.tech, "GET", `/equipment/${a.equipment.id}`)).json();
    expect(eq.history[0].contractId).toBeNull();
    const eqOwner = (await call(a.cookies.owner, "GET", `/equipment/${a.equipment.id}`)).json();
    expect(eqOwner.history[0].contractId).toBe(contract.id);
  });

  it("plano Básico também tem contratos", async () => {
    const basic = await company("BASIC");
    const contract = await createContract(basic);
    expect(contract.code).toBe("CT-0001");
    const gen = await call(basic.cookies.owner, "POST", `/contracts/${contract.id}/generate`, {
      period: contract.nextPreventive,
    });
    expect(gen.statusCode).toBe(201);
  });
});

describe("preventivas", () => {
  it("lista a gerar, gera a OS aprovada com cliente, endereço, equipamento e serviço; idempotente", async () => {
    const a = await company();
    const contract = await createContract(a); // começou há 45 dias: preventiva vencida
    const future = await createContract(a, {}, 30); // primeira preventiva daqui a 30 dias
    const due = (await call(a.cookies.owner, "GET", "/contracts/preventives")).json();
    expect(due.due.map((c: { id: string }) => c.id)).toEqual([contract.id]);
    expect(due.summary.active).toBe(2);

    const period = contract.nextPreventive as string;
    // Clique duplo / corrida: só uma OS.
    const [r1, r2] = await Promise.all([
      call(a.cookies.owner, "POST", `/contracts/${contract.id}/generate`, { period }),
      call(a.cookies.owner, "POST", `/contracts/${contract.id}/generate`, { period }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 201]);
    expect(r1.json().workOrder.id).toBe(r2.json().workOrder.id);
    const again = await call(a.cookies.manager, "POST", `/contracts/${contract.id}/generate`, {
      period,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().created).toBe(false);
    expect(await prisma.workOrder.count({ where: { contractId: contract.id } })).toBe(1);

    const os = (
      await call(a.cookies.owner, "GET", `/work-orders/${r1.json().workOrder.id}`)
    ).json();
    expect(os).toMatchObject({
      status: "SCHEDULED",
      quoteStatus: "APPROVED",
      // Preventiva vencida: a data do atendimento é hoje.
      scheduledDate: today,
      address: "Rua das Flores, 10 — Recife",
      totalCents: 0,
      customer: { id: a.customer.id },
      service: { id: a.service.id },
      contract: { id: contract.id, code: "CT-0001" },
      contractPeriod: period,
    });
    expect(os.items).toHaveLength(1);
    expect(os.items[0]).toMatchObject({ serviceId: a.service.id, unitPriceCents: 0 });
    expect(os.equipment.map((e: { id: string }) => e.id)).toEqual([a.equipment.id]);
    // Não gera cobrança (a preventiva é paga pela mensalidade, que é a cobrança do contrato).
    const finance = (await call(a.cookies.owner, "GET", "/finance?source=WORK_ORDER")).json();
    expect(finance.meta.total).toBe(0);
    expect(await prisma.receivable.count({ where: { workOrderId: os.id } })).toBe(0);

    // A próxima preventiva anda um mês; a de agora sai da lista (vence em ~15 dias).
    const detail = (await call(a.cookies.owner, "GET", `/contracts/${contract.id}`)).json();
    expect(detail.lastPreventive).toBe(period);
    expect(detail.nextPreventive).toBe(addMonths(period, 1));
    expect(detail.workOrders).toHaveLength(1);
    expect(detail.workOrders[0].period).toBe(period);
    // Período fora do calendário ou cedo demais.
    const wrong = await call(a.cookies.owner, "POST", `/contracts/${contract.id}/generate`, {
      period: addDays(period, 1),
    });
    expect(wrong.statusCode).toBe(400);
    const early = await call(a.cookies.owner, "POST", `/contracts/${future.id}/generate`, {
      period: future.nextPreventive,
    });
    expect(early.statusCode).toBe(409);
    expect(early.json().error.code).toBe("PREVENTIVE_TOO_EARLY");
  });

  it("técnico não gera; gestão gera; busca global acha o contrato por código e cliente", async () => {
    const a = await company();
    const contract = await createContract(a);
    const tech = await call(a.cookies.tech, "POST", `/contracts/${contract.id}/generate`, {
      period: contract.nextPreventive,
    });
    expect(tech.statusCode).toBe(403);
    for (const q of ["CT-0001", "Bom Preço"]) {
      const res = (await call(a.cookies.owner, "GET", `/search?q=${encodeURIComponent(q)}`)).json();
      const group = res.groups.find((g: { key: string }) => g.key === "contracts");
      expect(
        group.items.map((i: { id: string }) => i.id),
        q,
      ).toEqual([contract.id]);
      expect(group.items[0]).toMatchObject({ code: "CT-0001", href: `/contratos/${contract.id}` });
    }
    // Técnico: o grupo de contratos nem vem.
    const techSearch = (await call(a.cookies.tech, "GET", "/search?q=CT-0001")).json();
    expect(techSearch.groups.map((g: { key: string }) => g.key)).not.toContain("contracts");
  });
});
