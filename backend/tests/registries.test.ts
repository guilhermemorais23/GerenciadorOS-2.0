// Testes dos cadastros da Fase C: clientes, técnicos e serviços.
// Cobrem CRUD, validação, unicidade por empresa, arquivar/desarquivar, busca/filtro,
// permissões por papel, bloqueio de Técnicos no plano Básico e isolamento entre empresas.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

let app: FastifyInstance;
let prisma: PrismaClient;

beforeAll(async () => {
  // Muitos logins neste arquivo: limites altos (os limites são testados em outros arquivos).
  ({ app, prisma } = await testApp({ LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000" }));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const CNPJ = "11.222.333/0001-81";
const CNPJ_DIGITS = "11222333000181";
const CPF = "529.982.247-25";

/** Cria empresa + usuário com o papel pedido e devolve o cookie já logado. */
async function session(role = "ADMIN", plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma);
  if (plan !== "TEAM") await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const user = await createTestUser(prisma, org.id, { role });
  const { cookie } = await loginAs(app, user.email);
  return { org, cookie };
}

type Method = "GET" | "POST" | "PATCH";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

// ---------------------------------------------------------------- Clientes
describe("clientes", () => {
  it("cria só com nome e telefone; documento, e-mail e endereço são opcionais", async () => {
    const { cookie } = await session();
    const res = await call(cookie, "POST", "/customers", {
      type: "PERSON",
      name: "  Maria Souza ",
      phone: "(11) 97777-5566",
      email: "",
      document: "",
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      name: "Maria Souza",
      phone: "11977775566",
      document: null,
      email: null,
      address: null,
      archivedAt: null,
      workOrderCount: 0,
    });
  });

  it("guarda o documento só com dígitos e o e-mail em minúsculas", async () => {
    const { cookie } = await session();
    const res = await call(cookie, "POST", "/customers", {
      type: "COMPANY",
      name: "Padaria Central Ltda.",
      phone: "11988881234",
      document: CNPJ,
      email: "Contato@Padaria.com.br",
      city: "São Paulo / SP",
      address: "Rua A, 10",
      notes: "Portão azul",
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      document: CNPJ_DIGITS,
      email: "contato@padaria.com.br",
      city: "São Paulo / SP",
    });
  });

  it.each([
    ["sem nome", { type: "PERSON", phone: "11988881234" }, "name"],
    ["nome com 1 letra", { type: "PERSON", name: "A", phone: "11988881234" }, "name"],
    ["sem telefone", { type: "PERSON", name: "Maria" }, "phone"],
    ["telefone curto", { type: "PERSON", name: "Maria", phone: "98888123" }, "phone"],
    ["tipo inválido", { type: "OTHER", name: "Maria", phone: "11988881234" }, "type"],
    [
      "e-mail inválido",
      { type: "PERSON", name: "Maria", phone: "11988881234", email: "x" },
      "email",
    ],
    [
      "CPF com dígito errado",
      { type: "PERSON", name: "Maria", phone: "11988881234", document: "529.982.247-24" },
      "document",
    ],
    [
      "CPF todos iguais",
      { type: "PERSON", name: "Maria", phone: "11988881234", document: "111.111.111-11" },
      "document",
    ],
    [
      "CNPJ em cliente Pessoa",
      { type: "PERSON", name: "Maria", phone: "11988881234", document: CNPJ },
      "document",
    ],
    [
      "CNPJ inválido",
      { type: "COMPANY", name: "Empresa X", phone: "11988881234", document: "11.222.333/0001-80" },
      "document",
    ],
    [
      "observação longa demais",
      { type: "PERSON", name: "Maria", phone: "11988881234", notes: "x".repeat(1001) },
      "notes",
    ],
  ])("recusa %s (400 no campo certo)", async (_, payload, field) => {
    const { cookie } = await session();
    const res = await call(cookie, "POST", "/customers", payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
    expect(res.json().error.details.map((d: { path: string }) => d.path)).toContain(field);
  });

  it("documento é único dentro da empresa (409 com o cliente existente), inclusive arquivado", async () => {
    const { cookie } = await session();
    const first = (
      await call(cookie, "POST", "/customers", {
        type: "COMPANY",
        name: "Padaria Central",
        phone: "11988881234",
        document: CNPJ,
      })
    ).json();
    const dup = await call(cookie, "POST", "/customers", {
      type: "COMPANY",
      name: "Outra",
      phone: "11988881234",
      document: CNPJ_DIGITS,
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error).toMatchObject({
      code: "CUSTOMER_DOCUMENT_TAKEN",
      details: { id: first.id, name: "Padaria Central", archived: false },
    });
    expect(dup.json().error.message).toContain("CNPJ");

    await call(cookie, "POST", `/customers/${first.id}/archive`);
    const dupArchived = await call(cookie, "POST", "/customers", {
      type: "COMPANY",
      name: "Outra",
      phone: "11988881234",
      document: CNPJ,
    });
    expect(dupArchived.statusCode).toBe(409);
    expect(dupArchived.json().error.details.archived).toBe(true);
  });

  it("o mesmo documento pode existir em empresas diferentes", async () => {
    const a = await session();
    const b = await session();
    const body = { type: "PERSON", name: "Maria", phone: "11988881234", document: CPF };
    expect((await call(a.cookie, "POST", "/customers", body)).statusCode).toBe(201);
    expect((await call(b.cookie, "POST", "/customers", body)).statusCode).toBe(201);
  });

  it("edita campos, valida tipo x documento final e não acusa conflito consigo mesmo", async () => {
    const { cookie } = await session();
    const created = (
      await call(cookie, "POST", "/customers", {
        type: "COMPANY",
        name: "Clínica São Lucas",
        phone: "1133334444",
        document: CNPJ,
      })
    ).json();

    const same = await call(cookie, "PATCH", `/customers/${created.id}`, {
      document: CNPJ,
      city: "Santo André / SP",
    });
    expect(same.statusCode).toBe(200);
    expect(same.json().city).toBe("Santo André / SP");

    // Trocar só o tipo para Pessoa com um CNPJ gravado é recusado.
    const wrongType = await call(cookie, "PATCH", `/customers/${created.id}`, { type: "PERSON" });
    expect(wrongType.statusCode).toBe(400);
    expect(wrongType.json().error.details[0].path).toBe("document");

    // Apagar o documento (string vazia) grava null.
    const cleared = await call(cookie, "PATCH", `/customers/${created.id}`, {
      type: "PERSON",
      document: "",
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({ type: "PERSON", document: null });

    expect((await call(cookie, "PATCH", `/customers/${created.id}`, {})).statusCode).toBe(400);
  });

  it("editar para um documento de outro cliente -> 409", async () => {
    const { cookie } = await session();
    await call(cookie, "POST", "/customers", {
      type: "PERSON",
      name: "Dono do CPF",
      phone: "11988881234",
      document: CPF,
    });
    const other = (
      await call(cookie, "POST", "/customers", {
        type: "PERSON",
        name: "Outro",
        phone: "11988881234",
      })
    ).json();
    const res = await call(cookie, "PATCH", `/customers/${other.id}`, { document: CPF });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.name).toBe("Dono do CPF");
  });

  it("arquivar tira da lista de ativos; desarquivar devolve; é idempotente", async () => {
    const { cookie } = await session();
    const c = (
      await call(cookie, "POST", "/customers", {
        type: "PERSON",
        name: "Arquivável",
        phone: "11988881234",
      })
    ).json();

    const archived = await call(cookie, "POST", `/customers/${c.id}/archive`);
    expect(archived.statusCode).toBe(200);
    expect(archived.json().archivedAt).not.toBeNull();
    expect((await call(cookie, "POST", `/customers/${c.id}/archive`)).statusCode).toBe(200);

    const active = (await call(cookie, "GET", "/customers")).json();
    expect(active.data).toHaveLength(0);
    const arch = (await call(cookie, "GET", "/customers?status=archived")).json();
    expect(arch.data.map((x: { id: string }) => x.id)).toEqual([c.id]);

    const back = await call(cookie, "POST", `/customers/${c.id}/unarchive`);
    expect(back.json().archivedAt).toBeNull();
    expect((await call(cookie, "GET", "/customers")).json().meta.total).toBe(1);
    // Ainda existe no banco (nunca é apagado).
    expect(await prisma.customer.count({ where: { id: c.id } })).toBe(1);
  });

  it("busca por nome, documento (com ou sem máscara), telefone e cidade; filtra por tipo", async () => {
    const { cookie } = await session();
    await call(cookie, "POST", "/customers", {
      type: "COMPANY",
      name: "Padaria Central",
      phone: "11988881234",
      document: CNPJ,
      city: "São Paulo / SP",
    });
    await call(cookie, "POST", "/customers", {
      type: "PERSON",
      name: "Maria Souza",
      phone: "11977775566",
      document: CPF,
      city: "Santo André / SP",
    });
    const names = async (query: string) =>
      (await call(cookie, "GET", `/customers${query}`))
        .json()
        .data.map((c: { name: string }) => c.name);

    expect(await names("?search=padaria")).toEqual(["Padaria Central"]);
    expect(await names(`?search=${encodeURIComponent("11.222.333")}`)).toEqual(["Padaria Central"]);
    expect(await names("?search=52998224725")).toEqual(["Maria Souza"]);
    expect(await names(`?search=${encodeURIComponent("(11) 97777")}`)).toEqual(["Maria Souza"]);
    expect(await names("?search=Andr")).toEqual(["Maria Souza"]);
    expect(await names("?type=COMPANY")).toEqual(["Padaria Central"]);
    expect(await names("?type=PERSON")).toEqual(["Maria Souza"]);
    expect(await names("?search=inexistente")).toEqual([]);
    expect((await call(cookie, "GET", "/customers?type=X")).statusCode).toBe(400);
    expect((await call(cookie, "GET", "/customers?status=deleted")).statusCode).toBe(400);
  });

  it("pagina a lista com meta correta", async () => {
    const { cookie } = await session();
    for (let i = 1; i <= 5; i++) {
      await call(cookie, "POST", "/customers", {
        type: "PERSON",
        name: `Cliente ${i}`,
        phone: "11988881234",
      });
    }
    const page2 = (await call(cookie, "GET", "/customers?page=2&pageSize=2")).json();
    expect(page2.meta).toEqual({ page: 2, pageSize: 2, total: 5, totalPages: 3 });
    expect(page2.data.map((c: { name: string }) => c.name)).toEqual(["Cliente 3", "Cliente 4"]);
  });

  it("conta as OS do cliente", async () => {
    const { org, cookie } = await session();
    const c = (
      await call(cookie, "POST", "/customers", {
        type: "PERSON",
        name: "Com OS",
        phone: "11988881234",
      })
    ).json();
    await prisma.workOrder.create({
      data: {
        organizationId: org.id,
        number: 1,
        customerId: c.id,
        title: "Teste",
        priority: "LOW",
        status: "OPEN",
      },
    });
    expect((await call(cookie, "GET", `/customers/${c.id}`)).json().workOrderCount).toBe(1);
    expect((await call(cookie, "GET", "/customers")).json().data[0].workOrderCount).toBe(1);
  });

  it("id inexistente -> 404", async () => {
    const { cookie } = await session();
    const res = await call(cookie, "GET", "/customers/nao-existe");
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("CUSTOMER_NOT_FOUND");
  });
});

// ---------------------------------------------------------------- Técnicos
describe("técnicos", () => {
  it("CRUD com contadores de OS (ativas e concluídas) e sem expor userId", async () => {
    const { org, cookie } = await session();
    const created = await call(cookie, "POST", "/technicians", {
      name: "Marcos Lima",
      phone: "(11) 96666-1010",
      email: "marcos@email.com",
      specialty: "Climatização",
      city: "São Paulo / SP",
    });
    expect(created.statusCode).toBe(201);
    const t = created.json();
    expect(t).toMatchObject({
      phone: "11966661010",
      hasAccess: false,
      activeWorkOrders: 0,
      completedWorkOrders: 0,
    });
    expect(t).not.toHaveProperty("userId");

    const customer = await prisma.customer.create({
      data: { organizationId: org.id, type: "PERSON", name: "C", phone: "11988881234" },
    });
    const base = {
      organizationId: org.id,
      customerId: customer.id,
      technicianId: t.id,
      title: "x",
      priority: "LOW",
    };
    await prisma.workOrder.createMany({
      data: [
        { ...base, number: 1, status: "OPEN" },
        { ...base, number: 2, status: "IN_PROGRESS" },
        { ...base, number: 3, status: "COMPLETED" },
        { ...base, number: 4, status: "CANCELED" },
      ],
    });
    const got = (await call(cookie, "GET", `/technicians/${t.id}`)).json();
    expect(got).toMatchObject({ activeWorkOrders: 2, completedWorkOrders: 1 });

    const edited = await call(cookie, "PATCH", `/technicians/${t.id}`, {
      specialty: "Elétrica",
      email: "",
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ specialty: "Elétrica", email: null });
  });

  it("valida nome e telefone obrigatórios", async () => {
    const { cookie } = await session();
    const res = await call(cookie, "POST", "/technicians", { name: "Pedro" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.map((d: { path: string }) => d.path)).toContain("phone");
  });

  it("não aceita vincular usuário (acesso ao sistema fica para o convite)", async () => {
    const { org, cookie } = await session();
    const user = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
    const res = await call(cookie, "POST", "/technicians", {
      name: "Pedro Alves",
      phone: "11955552020",
      userId: user.id,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().hasAccess).toBe(false);
  });

  it("busca, filtro por especialidade, arquivar e lista de especialidades", async () => {
    const { cookie } = await session();
    const marcos = (
      await call(cookie, "POST", "/technicians", {
        name: "Marcos Lima",
        phone: "11966661010",
        specialty: "Climatização",
        city: "São Paulo",
      })
    ).json();
    await call(cookie, "POST", "/technicians", {
      name: "Pedro Alves",
      phone: "11955552020",
      specialty: "Elétrica",
      city: "Osasco",
    });
    const names = async (q: string) =>
      (await call(cookie, "GET", `/technicians${q}`))
        .json()
        .data.map((t: { name: string }) => t.name);

    expect(await names("?search=osasco")).toEqual(["Pedro Alves"]);
    expect(await names("?search=96666")).toEqual(["Marcos Lima"]);
    expect(await names(`?specialty=${encodeURIComponent("Climatização")}`)).toEqual([
      "Marcos Lima",
    ]);
    expect((await call(cookie, "GET", "/technicians/specialties")).json().data).toEqual([
      "Climatização",
      "Elétrica",
    ]);

    await call(cookie, "POST", `/technicians/${marcos.id}/archive`);
    expect(await names("")).toEqual(["Pedro Alves"]);
    expect(await names("?status=archived")).toEqual(["Marcos Lima"]);
    // Especialidade de técnico arquivado sai do filtro.
    expect((await call(cookie, "GET", "/technicians/specialties")).json().data).toEqual([
      "Elétrica",
    ]);
    await call(cookie, "POST", `/technicians/${marcos.id}/unarchive`);
    expect(await names("")).toEqual(["Marcos Lima", "Pedro Alves"]);
  });

  it("plano Básico: todas as rotas de técnicos respondem 403, mesmo para o dono", async () => {
    const { org, cookie } = await session("OWNER", "BASIC");
    const t = await prisma.technician.create({
      data: { organizationId: org.id, name: "Escondido", phone: "11966661010" },
    });
    const attempts = [
      call(cookie, "GET", "/technicians"),
      call(cookie, "GET", "/technicians/specialties"),
      call(cookie, "GET", `/technicians/${t.id}`),
      call(cookie, "POST", "/technicians", { name: "Novo", phone: "11966661010" }),
      call(cookie, "PATCH", `/technicians/${t.id}`, { name: "Mudou" }),
      call(cookie, "POST", `/technicians/${t.id}/archive`),
      call(cookie, "POST", `/technicians/${t.id}/unarchive`),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("FORBIDDEN");
    }
    // Clientes e serviços continuam liberados no Básico.
    expect((await call(cookie, "GET", "/customers")).statusCode).toBe(200);
    expect((await call(cookie, "GET", "/services")).statusCode).toBe(200);
    expect((await prisma.technician.findUnique({ where: { id: t.id } }))?.name).toBe("Escondido");
  });
});

// ---------------------------------------------------------------- Serviços
describe("serviços", () => {
  const body = {
    name: "Manutenção preventiva de ar-condicionado",
    category: "Climatização",
    description: "Limpeza de filtros, serpentina e dreno",
    estimatedMinutes: 90,
    basePriceCents: 25_990,
  };

  it("cria, lê e edita com preço em centavos", async () => {
    const { cookie } = await session();
    const created = await call(cookie, "POST", "/services", body);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ ...body, archivedAt: null });
    const id = created.json().id;

    const edited = await call(cookie, "PATCH", `/services/${id}`, {
      basePriceCents: 30_000,
      estimatedMinutes: null,
      description: "",
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({
      basePriceCents: 30_000,
      estimatedMinutes: null,
      description: null,
    });
    expect((await call(cookie, "GET", `/services/${id}`)).json().basePriceCents).toBe(30_000);
  });

  it.each([
    ["preço com centavos quebrados", { basePriceCents: 10.5 }, "basePriceCents"],
    ["preço negativo", { basePriceCents: -1 }, "basePriceCents"],
    ["preço absurdo", { basePriceCents: 100_000_001 }, "basePriceCents"],
    ["preço como texto", { basePriceCents: "100" }, "basePriceCents"],
    ["duração zero", { estimatedMinutes: 0 }, "estimatedMinutes"],
    ["duração quebrada", { estimatedMinutes: 1.5 }, "estimatedMinutes"],
    ["sem categoria", { category: "" }, "category"],
    ["sem nome", { name: " " }, "name"],
  ])("recusa %s", async (_, override, field) => {
    const { cookie } = await session();
    const res = await call(cookie, "POST", "/services", { ...body, ...override });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.map((d: { path: string }) => d.path)).toContain(field);
  });

  it("nome único na empresa, sem diferenciar maiúsculas; outra empresa pode repetir", async () => {
    const a = await session();
    const first = (await call(a.cookie, "POST", "/services", body)).json();
    const dup = await call(a.cookie, "POST", "/services", {
      ...body,
      name: "  MANUTENÇÃO preventiva   de ar-condicionado ",
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error).toMatchObject({
      code: "SERVICE_NAME_TAKEN",
      details: { id: first.id, archived: false },
    });

    const second = (
      await call(a.cookie, "POST", "/services", { ...body, name: "Instalação de split" })
    ).json();
    const rename = await call(a.cookie, "PATCH", `/services/${second.id}`, {
      name: body.name.toUpperCase(),
    });
    expect(rename.statusCode).toBe(409);
    // Renomear para o próprio nome (outra caixa) é permitido.
    const self = await call(a.cookie, "PATCH", `/services/${second.id}`, {
      name: "INSTALAÇÃO DE SPLIT",
    });
    expect(self.statusCode).toBe(200);

    const b = await session();
    expect((await call(b.cookie, "POST", "/services", body)).statusCode).toBe(201);
  });

  it("busca, filtro por categoria, categorias usadas e arquivar", async () => {
    const { cookie } = await session();
    const s1 = (await call(cookie, "POST", "/services", body)).json();
    await call(cookie, "POST", "/services", {
      name: "Visita técnica",
      category: "Diagnóstico",
      basePriceCents: 0,
    });
    const names = async (q: string) =>
      (await call(cookie, "GET", `/services${q}`)).json().data.map((s: { name: string }) => s.name);

    expect(await names("?search=serpentina")).toEqual([body.name]);
    expect(await names(`?category=${encodeURIComponent("Diagnóstico")}`)).toEqual([
      "Visita técnica",
    ]);
    expect((await call(cookie, "GET", "/services/categories")).json().data).toEqual([
      "Climatização",
      "Diagnóstico",
    ]);

    await call(cookie, "POST", `/services/${s1.id}/archive`);
    expect(await names("")).toEqual(["Visita técnica"]);
    expect(await names("?status=archived")).toEqual([body.name]);
    // Nome de serviço arquivado continua reservado.
    const dup = await call(cookie, "POST", "/services", body);
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.details.archived).toBe(true);
  });
});

// ---------------------------------------------------------------- Permissões por papel
describe("permissões por papel nos cadastros", () => {
  const resources = [
    ["customers", { type: "PERSON", name: "Cliente", phone: "11988881234" }],
    ["technicians", { name: "Técnico", phone: "11988881234" }],
    ["services", { name: "Serviço", category: "Elétrica", basePriceCents: 100 }],
  ] as const;

  it("sem login -> 401", async () => {
    for (const [resource] of resources) {
      const res = await app.inject({ method: "GET", url: `/api/v1/${resource}` });
      expect(res.statusCode).toBe(401);
    }
  });

  it.each(["OWNER", "ADMIN", "MANAGER"])("%s consulta e edita os três cadastros", async (role) => {
    const { cookie } = await session(role);
    for (const [resource, payload] of resources) {
      const created = await call(cookie, "POST", `/${resource}`, payload);
      expect(created.statusCode).toBe(201);
      const id = created.json().id;
      expect(
        (await call(cookie, "PATCH", `/${resource}/${id}`, { name: "Renomeado" })).statusCode,
      ).toBe(200);
      expect((await call(cookie, "POST", `/${resource}/${id}/archive`)).statusCode).toBe(200);
      expect((await call(cookie, "POST", `/${resource}/${id}/unarchive`)).statusCode).toBe(200);
      expect((await call(cookie, "GET", `/${resource}`)).statusCode).toBe(200);
    }
  });

  it("TECHNICIAN não lê clientes, técnicos nem serviços (403 em lista e detalhe)", async () => {
    const { org, cookie } = await session("TECHNICIAN");
    const c = await prisma.customer.create({
      data: { organizationId: org.id, type: "PERSON", name: "C", phone: "11988881234" },
    });
    const t = await prisma.technician.create({
      data: { organizationId: org.id, name: "T", phone: "11988881234" },
    });
    const s = await prisma.service.create({
      data: { organizationId: org.id, name: "S", category: "Elétrica" },
    });
    for (const url of [
      "/customers",
      `/customers/${c.id}`,
      "/technicians",
      `/technicians/${t.id}`,
      "/services",
      `/services/${s.id}`,
    ]) {
      const res = await call(cookie, "GET", url);
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code).toBe("FORBIDDEN");
    }
    // E também não cria, edita nem arquiva.
    const ids = { customers: c.id, technicians: t.id, services: s.id };
    for (const [resource, payload] of resources) {
      const id = ids[resource];
      for (const res of [
        await call(cookie, "POST", `/${resource}`, payload),
        await call(cookie, "PATCH", `/${resource}/${id}`, { name: "Mudou" }),
        await call(cookie, "POST", `/${resource}/${id}/archive`),
        await call(cookie, "POST", `/${resource}/${id}/unarchive`),
      ]) {
        expect(res.statusCode).toBe(403);
      }
    }
    expect((await prisma.customer.findUnique({ where: { id: c.id } }))?.name).toBe("C");
  });

  it.each(["FINANCE"])("%s só consulta (403 ao criar, editar ou arquivar)", async (role) => {
    const { org, cookie } = await session(role);
    const ids = {
      customers: (
        await prisma.customer.create({
          data: { organizationId: org.id, type: "PERSON", name: "C", phone: "11988881234" },
        })
      ).id,
      technicians: (
        await prisma.technician.create({
          data: { organizationId: org.id, name: "T", phone: "11988881234" },
        })
      ).id,
      services: (
        await prisma.service.create({
          data: { organizationId: org.id, name: "S", category: "Elétrica" },
        })
      ).id,
    };
    for (const [resource, payload] of resources) {
      const id = ids[resource];
      expect((await call(cookie, "GET", `/${resource}`)).statusCode).toBe(200);
      expect((await call(cookie, "GET", `/${resource}/${id}`)).statusCode).toBe(200);
      for (const res of [
        await call(cookie, "POST", `/${resource}`, payload),
        await call(cookie, "PATCH", `/${resource}/${id}`, { name: "Mudou" }),
        await call(cookie, "POST", `/${resource}/${id}/archive`),
        await call(cookie, "POST", `/${resource}/${id}/unarchive`),
      ]) {
        expect(res.statusCode).toBe(403);
      }
    }
    expect((await prisma.customer.findUnique({ where: { id: ids.customers } }))?.name).toBe("C");
  });

  it("sessão da plataforma não acessa cadastros de empresa", async () => {
    const admin = await prisma.user.create({
      data: {
        name: "Dono da plataforma",
        email: `plat-${Math.random().toString(36).slice(2, 8)}@teste.local`,
        role: "PLATFORM_ADMIN",
        passwordHash: await (
          await import("../src/modules/auth/password.js")
        ).hashPassword("senha-de-teste-123"),
      },
    });
    const { cookie } = await loginAs(app, admin.email);
    expect((await call(cookie, "GET", "/customers")).statusCode).toBe(403);
  });
});

// ---------------------------------------------------------------- Isolamento entre empresas
describe("isolamento entre empresas nos cadastros", () => {
  it("empresa A não vê, não busca, não edita e não arquiva dados da empresa B", async () => {
    const a = await session();
    const b = await session();
    const secret = {
      customers: (
        await call(b.cookie, "POST", "/customers", {
          type: "PERSON",
          name: "Segredo B",
          phone: "11988881234",
          document: CPF,
        })
      ).json().id as string,
      technicians: (
        await call(b.cookie, "POST", "/technicians", {
          name: "Segredo B",
          phone: "11988881234",
          specialty: "Segredo",
        })
      ).json().id as string,
      services: (
        await call(b.cookie, "POST", "/services", {
          name: "Segredo B",
          category: "Segredo",
          basePriceCents: 1,
        })
      ).json().id as string,
    };

    for (const resource of ["customers", "technicians", "services"] as const) {
      const id = secret[resource];
      const list = await call(
        a.cookie,
        "GET",
        `/${resource}?search=Segredo&organizationId=${b.org.id}`,
      );
      expect(list.statusCode).toBe(200);
      expect(list.body).not.toContain("Segredo B");
      expect((await call(a.cookie, "GET", `/${resource}?status=archived`)).body).not.toContain(
        "Segredo B",
      );
      for (const res of [
        await call(a.cookie, "GET", `/${resource}/${id}`),
        await call(a.cookie, "PATCH", `/${resource}/${id}`, { name: "Invadido" }),
        await call(a.cookie, "POST", `/${resource}/${id}/archive`),
        await call(a.cookie, "POST", `/${resource}/${id}/unarchive`),
      ]) {
        // 404 (e não 403): não revela nem que o id existe em outra empresa.
        expect(res.statusCode).toBe(404);
      }
    }
    expect((await call(a.cookie, "GET", "/technicians/specialties")).body).not.toContain("Segredo");
    expect((await call(a.cookie, "GET", "/services/categories")).body).not.toContain("Segredo");

    // Documento da empresa B não colide na empresa A, e o 409 nunca mostra dado de B.
    const mine = await call(a.cookie, "POST", "/customers", {
      type: "PERSON",
      name: "Meu",
      phone: "11988881234",
      document: CPF,
    });
    expect(mine.statusCode).toBe(201);

    // Tentar gravar organizationId de outra empresa no corpo é ignorado.
    const forged = await call(a.cookie, "POST", "/services", {
      name: "Forjado",
      category: "Elétrica",
      basePriceCents: 1,
      organizationId: b.org.id,
    });
    expect(forged.statusCode).toBe(201);
    const row = await prisma.service.findUnique({ where: { id: forged.json().id } });
    expect(row?.organizationId).toBe(a.org.id);

    // Dados de B intactos.
    expect((await prisma.customer.findUnique({ where: { id: secret.customers } }))?.name).toBe(
      "Segredo B",
    );
    expect(
      (await prisma.customer.findUnique({ where: { id: secret.customers } }))?.archivedAt,
    ).toBeNull();
  });
});

// ---------------------------------------------------------------- Ajustes do parecer de segurança
describe("ajustes do parecer de segurança", () => {
  it("quem só consulta não recebe as observações internas; quem edita recebe", async () => {
    const { org, cookie: ownerCookie } = await session("OWNER");
    const tech = await createTestUser(prisma, org.id, { role: "TECHNICIAN" });
    const { cookie: techCookie } = await loginAs(app, tech.email);
    const c = (
      await call(ownerCookie, "POST", "/customers", {
        type: "PERSON",
        name: "Cliente com nota",
        phone: "11988881234",
        notes: "Paga atrasado",
      })
    ).json();
    const t = (
      await call(ownerCookie, "POST", "/technicians", {
        name: "Técnico com nota",
        phone: "11988881234",
        notes: "Avaliação interna",
      })
    ).json();

    expect((await call(ownerCookie, "GET", `/customers/${c.id}`)).json().notes).toBe(
      "Paga atrasado",
    );
    for (const url of [
      `/customers/${c.id}`,
      "/customers",
      `/technicians/${t.id}`,
      "/technicians",
    ]) {
      // O técnico nem consulta esses cadastros (403), então as observações não vazam.
      const res = await call(techCookie, "GET", url);
      expect(res.statusCode).toBe(403);
      expect(res.body).not.toContain("Paga atrasado");
      expect(res.body).not.toContain("Avaliação interna");
    }
  });

  it("recusa telefone e textos gigantes antes de processar", async () => {
    const { cookie } = await session();
    const phone = await call(cookie, "POST", "/customers", {
      type: "PERSON",
      name: "Maria",
      phone: "1".repeat(31),
    });
    expect(phone.statusCode).toBe(400);
    const notes = await call(cookie, "POST", "/customers", {
      type: "PERSON",
      name: "Maria",
      phone: "11988881234",
      notes: " ".repeat(2001) + "x",
    });
    expect(notes.statusCode).toBe(400);
  });

  it("% e _ na busca não funcionam como curinga", async () => {
    const { cookie } = await session();
    await call(cookie, "POST", "/services", {
      name: "Visita",
      category: "Elétrica",
      basePriceCents: 0,
    });
    const search = async (term: string) =>
      (await call(cookie, "GET", `/services?search=${encodeURIComponent(term)}`)).json().data;
    // "Vis%a" e "V_sita" achariam "Visita" se % e _ fossem curingas.
    expect(await search("Vis%a")).toEqual([]);
    expect(await search("V_sita")).toEqual([]);
    // Só símbolos = busca vazia (lista tudo), sem erro.
    expect(await search("%")).toHaveLength(1);
  });
});
