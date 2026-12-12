// Mensalidade do contrato e aviso de cobrança vencida (Fase H, Etapa 2). Cobrem: geração
// idempotente por contrato + competência (também com execuções ao mesmo tempo), meses que
// faltaram com o servidor desligado, fim da vigência, cancelamento (futuras canceladas,
// vencidas continuam), "gerar mensalidade" desligado, a lista no detalhe do contrato e o
// aviso de vencida no sino (1 por cobrança, para quem cuida do financeiro).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { localDayKey } from "../src/shared/day.js";
import {
  generateContractFees,
  notifyOverdueReceivables,
} from "../src/modules/finance/finance-cycle.js";
import {
  addDaysToDay,
  addMonthsToCompetence,
  addMonthsToDay,
  competenceOf,
} from "../src/modules/finance/receivable-rules.js";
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

const today = localDayKey(new Date());
const thisMonth = competenceOf(today);
/** Um instante "daqui a N meses" (meio-dia em Brasília do dia 15). */
const monthsAhead = (n: number) =>
  new Date(`${addMonthsToCompetence(thisMonth, n)}-15T15:00:00.000Z`);

async function company() {
  const org = await createTestOrganization(prisma, "Climatiza Mensal");
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const tech = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: "Mercado Bom Preço" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Preventiva", basePriceCents: 0 },
  });
  return {
    org,
    customer,
    service,
    users: { owner, finance, tech },
    cookies: {
      owner: (await loginAs(app, owner.email)).cookie,
      finance: (await loginAs(app, finance.email)).cookie,
    },
  };
}
type Company = Awaited<ReturnType<typeof company>>;

async function createContract(c: Company, body: Record<string, unknown>) {
  const res = await call(c.cookies.owner, "POST", "/contracts", {
    customerId: c.customer.id,
    title: "Manutenção mensal",
    monthlyCents: 35000,
    frequency: "MONTHLY",
    serviceId: c.service.id,
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`contrato: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; code: string };
}

const fees = (contractId: string) =>
  prisma.receivable.findMany({ where: { contractId }, orderBy: { competence: "asc" } });

describe("mensalidade do contrato", () => {
  it("ao salvar já gera do mês do início até o mês atual, com o dia do vencimento", async () => {
    const c = await company();
    const start = `${addMonthsToCompetence(thisMonth, -2)}-05`;
    const ct = await createContract(c, {
      startDate: start,
      endDate: addDaysToDay(addMonthsToDay(start, 12), -1),
      billingDay: 20,
    });
    const rows = await fees(ct.id);
    expect(rows.map((r) => [r.competence, r.dueDate, r.amountCents, r.status])).toEqual([
      [
        addMonthsToCompetence(thisMonth, -2),
        `${addMonthsToCompetence(thisMonth, -2)}-20`,
        35000,
        "OPEN",
      ],
      [
        addMonthsToCompetence(thisMonth, -1),
        `${addMonthsToCompetence(thisMonth, -1)}-20`,
        35000,
        "OPEN",
      ],
      [thisMonth, `${thisMonth}-20`, 35000, "OPEN"],
    ]);
    expect(rows[0]!.description).toMatch(new RegExp(`Mensalidade .* · ${ct.code}`));

    // Idempotente: rodar de novo não duplica.
    expect(await generateContractFees(prisma, new Date(), c.org.id)).toBe(0);
    // Corrida: 5 execuções ao mesmo tempo no mês seguinte criam UMA cobrança.
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => generateContractFees(prisma, monthsAhead(1), c.org.id)),
    );
    expect(results.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await fees(ct.id)).toHaveLength(4);

    // Servidor desligado 3 meses: a geração alcança os que faltaram.
    expect(await generateContractFees(prisma, monthsAhead(4), c.org.id)).toBe(3);
    expect((await fees(ct.id)).map((r) => r.competence).at(-1)).toBe(
      addMonthsToCompetence(thisMonth, 4),
    );
  });

  it("nada antes do início nem depois do fim; desligado ou sem valor não gera", async () => {
    const c = await company();
    const nextMonth = addMonthsToCompetence(thisMonth, 1);
    const future = await createContract(c, {
      startDate: `${nextMonth}-10`,
      endDate: `${addMonthsToCompetence(thisMonth, 2)}-28`,
    });
    expect(await fees(future.id)).toHaveLength(0);
    await generateContractFees(prisma, monthsAhead(12), c.org.id);
    expect((await fees(future.id)).map((r) => r.competence)).toEqual([
      nextMonth,
      addMonthsToCompetence(thisMonth, 2),
    ]);

    const off = await createContract(c, {
      startDate: `${thisMonth}-01`,
      endDate: addDaysToDay(`${thisMonth}-01`, 300),
      generateMonthly: false,
    });
    const free = await createContract(c, {
      startDate: `${thisMonth}-01`,
      endDate: addDaysToDay(`${thisMonth}-01`, 300),
      monthlyCents: 0,
    });
    await generateContractFees(prisma, monthsAhead(3), c.org.id);
    expect(await fees(off.id)).toHaveLength(0);
    expect(await fees(free.id)).toHaveLength(0);
  });

  it("ligar a geração depois começa no mês atual, sem cobrar os meses passados", async () => {
    const c = await company();
    const contract = await createContract(c, {
      startDate: `${addMonthsToCompetence(thisMonth, -3)}-01`,
      endDate: addMonthsToDay(today, 6),
      generateMonthly: false,
    });
    await generateContractFees(prisma, new Date(), c.org.id);
    expect(await fees(contract.id)).toHaveLength(0);

    const url = `/contracts/${contract.id}`;
    const on = await call(c.cookies.owner, "PATCH", url, { generateMonthly: true });
    expect(on.statusCode).toBe(200);
    expect((await fees(contract.id)).map((r) => r.competence)).toEqual([thisMonth]);

    // Salvar de novo já ligado não muda o mês de início nem duplica.
    await call(c.cookies.owner, "PATCH", url, { generateMonthly: true, notes: "Ok" });
    expect(await fees(contract.id)).toHaveLength(1);
  });

  it("a migração deixa desligada a mensalidade dos contratos que já existiam", () => {
    const sql = readFileSync(
      new URL(
        "../prisma/migrations/20261208150000_fase_h_cobrancas/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    expect(sql).toContain('UPDATE "Contract" SET "generateMonthly" = false;');
  });

  it("um contrato com problema não para os outros", async () => {
    const c = await company();
    const body = { startDate: `${thisMonth}-01`, endDate: addMonthsToDay(today, 6) };
    const bad = await createContract(c, body);
    const good = await createContract(c, body);
    // Dia inválido gravado à força: a conta do vencimento falha só neste contrato.
    const broken = new Proxy(prisma, {
      get(target, key) {
        if (key !== "receivable") return Reflect.get(target, key) as unknown;
        return {
          findMany: (args: { where: { contractId: string } }) =>
            args.where.contractId === bad.id
              ? Promise.reject(new Error("falhou"))
              : target.receivable.findMany(args as never),
        };
      },
    });
    const errors: unknown[] = [];
    const made = await generateContractFees(broken, monthsAhead(1), c.org.id, {
      onError: (_err, ref) => errors.push(ref),
    });
    expect(made).toBe(1);
    expect(errors).toEqual([{ contractId: bad.id }]);
    expect(await fees(good.id)).toHaveLength(2);
  });

  it("cancelado: futuras abertas canceladas, vencidas continuam; não gera mais", async () => {
    const c = await company();
    const start = `${addMonthsToCompetence(thisMonth, -2)}-01`;
    const ct = await createContract(c, {
      startDate: start,
      endDate: addDaysToDay(addMonthsToDay(start, 12), -1),
      billingDay: 1,
    });
    // Uma mensalidade com vencimento futuro (dentro do mês atual pode já ter vencido no dia 1).
    await generateContractFees(prisma, monthsAhead(0), c.org.id);
    const futureFee = await prisma.receivable.create({
      data: {
        organizationId: c.org.id,
        source: "CONTRACT",
        contractId: ct.id,
        competence: "2099-01",
        customerId: c.customer.id,
        description: "Mensalidade futura",
        amountCents: 35000,
        dueDate: addDaysToDay(today, 5),
      },
    });
    const res = await call(c.cookies.owner, "POST", `/contracts/${ct.id}/cancel`, {
      reason: "Cliente encerrou",
    });
    expect(res.statusCode).toBe(200);
    const rows = await fees(ct.id);
    const overdue = rows.filter((r) => r.dueDate! < today);
    expect(overdue.length).toBeGreaterThanOrEqual(2);
    expect(overdue.every((r) => r.status === "OPEN")).toBe(true);
    expect(rows.find((r) => r.id === futureFee.id)!.status).toBe("CANCELED");
    // Depois do cancelamento não gera os meses seguintes.
    expect(await generateContractFees(prisma, monthsAhead(6), c.org.id)).toBe(0);

    // Cancelar de novo depois que o servidor ficou parado: o que faltava entra ANTES do
    // cancelamento (vencida continua devida; a que ainda ia vencer nasce cancelada).
    const late = await createContract(c, {
      startDate: start,
      endDate: addDaysToDay(addMonthsToDay(start, 12), -1),
      billingDay: 1,
    });
    await prisma.receivable.deleteMany({ where: { contractId: late.id } });
    await call(c.cookies.owner, "POST", `/contracts/${late.id}/cancel`, { reason: "Encerrou" });
    const lateRows = await fees(late.id);
    expect(lateRows).toHaveLength(3);
    expect(lateRows.every((r) => r.dueDate! < today === (r.status === "OPEN"))).toBe(true);
    // Contrato já cancelado sem nenhuma mensalidade (antes da Fase H): nada nasce.
    await prisma.receivable.deleteMany({ where: { contractId: late.id } });
    expect(await generateContractFees(prisma, new Date(), c.org.id)).toBe(0);

    // Detalhe do contrato lista as mensalidades com a situação (vencida calculada).
    const detail = (await call(c.cookies.owner, "GET", `/contracts/${ct.id}`)).json();
    expect(detail.fees.length).toBe(rows.length);
    expect(detail.fees.some((f: { situation: string }) => f.situation === "OVERDUE")).toBe(true);
  });
});

describe("aviso de cobrança vencida no sino", () => {
  it("1 aviso por cobrança, para dono/admin/gestor/financeiro, mesmo com corrida", async () => {
    const c = await company();
    const make = (dueDate: string) =>
      prisma.receivable.create({
        data: {
          organizationId: c.org.id,
          source: "MANUAL",
          customerId: c.customer.id,
          description: "Venda avulsa",
          amountCents: 12345,
          dueDate,
        },
      });
    const late = await make(addDaysToDay(today, -1));
    await make(today); // vence hoje: ainda não é vencida
    const results = await Promise.all(
      [1, 2, 3].map(() => notifyOverdueReceivables(prisma, new Date(), c.org.id)),
    );
    expect(results.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await notifyOverdueReceivables(prisma, new Date(), c.org.id)).toBe(0);
    const notes = await prisma.notification.findMany({
      where: { organizationId: c.org.id, type: "RECEIVABLE_OVERDUE" },
    });
    // Dono e financeiro recebem; o técnico não.
    expect(notes.map((n) => n.userId).sort()).toEqual(
      [c.users.owner.id, c.users.finance.id].sort(),
    );
    expect(notes[0]).toMatchObject({ receivableId: late.id, level: "ERROR" });
    expect(notes[0]!.message).toMatch(/R\$ 123,45/);

    // Baixa dada antes de vencer: não avisa. Vencimento alterado: pode avisar de novo.
    const paid = await make(addDaysToDay(today, -3));
    await call(c.cookies.finance, "POST", `/finance/receivables/${paid.id}/settle`, {
      paymentMethod: "CASH",
    });
    expect(await notifyOverdueReceivables(prisma, new Date(), c.org.id)).toBe(0);
    const bell = (await call(c.cookies.finance, "GET", "/notifications")).json();
    expect(bell.items[0]).toMatchObject({ type: "RECEIVABLE_OVERDUE", receivableId: late.id });
  });
});
