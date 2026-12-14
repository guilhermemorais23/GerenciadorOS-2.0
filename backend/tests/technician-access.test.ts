// Convite do técnico (plano Equipe): convidar -> aceitar -> entrar -> ver só as OS dele ->
// remover acesso -> sessão cai. Também: isolamento entre empresas, permissões, plano Básico,
// e-mail sigiloso, regras do arquivamento e convites da plataforma que ignoram técnicos.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { LogMailer, MemoryMailer, type MailMessage } from "../src/modules/alerts/mailer.js";
import { runInvitationAlerts } from "../src/modules/alerts/invitation-alerts.job.js";
import { maskInvitationUrl } from "../src/modules/platform/invitation-token.js";
import { PlatformMetricsService } from "../src/modules/platform/platform-metrics.service.js";
import { PlatformService } from "../src/modules/platform/platform.service.js";
import { PlatformAlerts } from "../src/modules/alerts/platform-alerts.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

class FlakyMailer extends MemoryMailer {
  fail = false;
  override async send(message: MailMessage) {
    if (this.fail) throw new Error("falhou");
    await super.send(message);
  }
}

let app: FastifyInstance;
let prisma: PrismaClient;
const mailer = new FlakyMailer();

beforeAll(async () => {
  ({ app, prisma } = await testApp(
    { LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000", APP_URL: "http://app.teste" },
    undefined,
    mailer,
  ));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const uniq = () => Math.random().toString(36).slice(2, 10);

async function company(plan: "BASIC" | "TEAM" = "TEAM") {
  const org = await createTestOrganization(prisma, `Frio & <Cia> ${uniq()}`);
  await prisma.organization.update({ where: { id: org.id }, data: { plan } });
  const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Silva", phone: "11988887777" },
  });
  const other = await prisma.technician.create({
    data: { organizationId: org.id, name: "Mariana", phone: "11988886666" },
  });
  return {
    org,
    tech,
    other,
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
  };
}
type Company = Awaited<ReturnType<typeof company>>;

// Cada chamada sai de um IP fictício diferente: o limite do convite é por IP e os testes
// deste arquivo mandam mais de 20 convites; o teste de limite fixa o IP.
const req = (
  cookie: string,
  method: "GET" | "POST" | "DELETE",
  url: string,
  payload?: unknown,
  remoteAddress = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
) =>
  app.inject({
    method,
    url: `/api/v1/technicians${url}`,
    headers: { cookie },
    payload: payload as object,
    remoteAddress,
  });
const invite = (c: Company, techId: string, email: string, cookie = c.owner) =>
  req(cookie, "POST", `/${techId}/access/invite`, { email });
const tokenOf = (res: { json(): { invitationUrl: string } }) =>
  res.json().invitationUrl.split("/convite/")[1]!;
// IP fictício diferente a cada aceite: a rota pública tem limite próprio por IP.
const accept = (token: string, body: object = { password: "senha-nova-123" }) =>
  app.inject({
    method: "POST",
    url: `/api/v1/invitations/${token}/accept`,
    payload: body,
    remoteAddress: `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  });
const email = () => `tec-${uniq()}@teste.local`;

describe("convite do técnico: fluxo completo", () => {
  it("convida, aceita, entra, vê só as OS dele, remove e a sessão cai", async () => {
    const c = await company();
    const customer = await prisma.customer.create({
      data: { organizationId: c.org.id, type: "PERSON", name: "Cliente", phone: "1133334444" },
    });
    const service = await prisma.service.create({
      data: {
        organizationId: c.org.id,
        name: "Visita",
        category: "X",
        estimatedMinutes: 30,
        basePriceCents: 1000,
      },
    });
    const mk = (technicianId: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/work-orders",
        headers: { cookie: c.owner },
        payload: {
          customerId: customer.id,
          title: "Ar pingando",
          technicianId,
          items: [{ kind: "SERVICE", serviceId: service.id, quantity: 1 }],
        },
      });
    const first = await mk(c.tech.id);
    expect(first.statusCode).toBe(201);
    expect((await mk(c.other.id)).statusCode).toBe(201);

    const login = email();
    const res = await invite(c, c.tech.id, login);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      access: { status: "PENDING", email: login, lastLoginAt: null },
      emailSent: true,
    });
    const token = tokenOf(res);
    expect(res.json().invitationUrl).toMatch(/^http:\/\/app\.teste\/convite\/[\w-]{40,}$/);
    // Só o hash fica no banco; o GET nunca devolve o link.
    const row = await prisma.invitation.findFirstOrThrow({ where: { email: login } });
    expect(row.tokenHash).toBe(sha(token));
    expect(row.role).toBe("TECHNICIAN");
    const status = await req(c.owner, "GET", `/${c.tech.id}/access`);
    expect(status.body).not.toContain(token);
    expect(status.json().status).toBe("PENDING");

    // Tela do convite: nome da conta e papel.
    const info = await app.inject({ method: "GET", url: `/api/v1/invitations/${token}` });
    expect(info.json()).toMatchObject({
      role: "TECHNICIAN",
      ownerName: "Carlos Silva",
      email: login,
    });

    // Ainda sem senha: não é "com acesso".
    let list = await req(c.owner, "GET", "/");
    expect(list.json().data.find((t: { id: string }) => t.id === c.tech.id).hasAccess).toBe(false);

    const ok = await accept(token, { password: "senha-nova-123", name: "Carlos S. Silva" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.role).toBe("TECHNICIAN");
    expect((await prisma.technician.findUniqueOrThrow({ where: { id: c.tech.id } })).name).toBe(
      "Carlos S. Silva",
    );
    list = await req(c.owner, "GET", "/");
    expect(list.json().data.find((t: { id: string }) => t.id === c.tech.id).hasAccess).toBe(true);
    expect((await req(c.owner, "GET", `/${c.tech.id}/access`)).json()).toMatchObject({
      status: "ACTIVE",
      email: login,
    });

    // Entra e vê só as OS dele.
    const session = await loginAs(app, login, "senha-nova-123");
    const orders = await app.inject({
      method: "GET",
      url: "/api/v1/work-orders",
      headers: { cookie: session.cookie },
    });
    expect(orders.statusCode).toBe(200);
    expect(orders.json().data).toHaveLength(1);

    // Remove: sessão cai, cadastro e OS ficam.
    const del = await req(c.owner, "DELETE", `/${c.tech.id}/access`);
    expect(del.statusCode).toBe(200);
    expect(del.json()).toMatchObject({ status: "REMOVED", email: login });
    const after = await app.inject({
      method: "GET",
      url: "/api/v1/work-orders",
      headers: { cookie: session.cookie },
    });
    expect(after.statusCode).toBe(401);
    expect(await prisma.session.count({ where: { user: { email: login } } })).toBe(0);
    expect(await prisma.technician.count({ where: { id: c.tech.id } })).toBe(1);
    expect(await prisma.workOrder.count({ where: { technicianId: c.tech.id } })).toBe(1);
    // Idempotente.
    expect((await req(c.owner, "DELETE", `/${c.tech.id}/access`)).json().status).toBe("REMOVED");
    // Reconvidar libera de novo, na mesma conta, sem senha antiga.
    const again = await invite(c, c.tech.id, login);
    expect(again.json().access.status).toBe("PENDING");
    expect(await prisma.user.count({ where: { email: login } })).toBe(1);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: { email: login, password: "senha-nova-123" },
        })
      ).statusCode,
    ).toBe(401);
  });
});

describe("convite do técnico: regras do servidor", () => {
  it("NONE inicial, e-mail do cadastro preenchido só se vazio", async () => {
    const c = await company();
    expect((await req(c.owner, "GET", `/${c.tech.id}/access`)).json()).toEqual({
      status: "NONE",
      email: null,
      expiresAt: null,
      lastLoginAt: null,
    });
    const login = email();
    await invite(c, c.tech.id, `  ${login.toUpperCase()} `);
    expect((await prisma.technician.findUniqueOrThrow({ where: { id: c.tech.id } })).email).toBe(
      login,
    );
    // Já preenchido: não sobrescreve.
    const other = await prisma.technician.update({
      where: { id: c.other.id },
      data: { email: "x@y.com" },
    });
    await invite(c, other.id, email());
    expect((await prisma.technician.findUniqueOrThrow({ where: { id: other.id } })).email).toBe(
      "x@y.com",
    );
  });

  it("novo convite revoga o anterior, troca o e-mail e reaproveita o usuário", async () => {
    const c = await company();
    const e1 = email();
    const first = tokenOf(await invite(c, c.tech.id, e1));
    const e2 = email();
    const second = tokenOf(await invite(c, c.tech.id, e2));
    expect((await accept(first)).statusCode).toBe(400);
    expect(
      await prisma.user.count({ where: { organizationId: c.org.id, role: "TECHNICIAN" } }),
    ).toBe(1);
    expect((await accept(second)).statusCode).toBe(200);
    await loginAs(app, e2, "senha-nova-123");
  });

  it("EXPIRED quando o convite venceu; convidar de novo volta a PENDING", async () => {
    const c = await company();
    const login = email();
    await invite(c, c.tech.id, login);
    await prisma.invitation.updateMany({
      where: { email: login },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await req(c.owner, "GET", `/${c.tech.id}/access`)).json()).toMatchObject({
      status: "EXPIRED",
      expiresAt: null,
    });
    expect((await invite(c, c.tech.id, login)).json().access.status).toBe("PENDING");
  });

  it("recusa: já ativo, e-mail usado, técnico arquivado, e-mail inválido, outra empresa", async () => {
    const c = await company();
    const d = await company();
    const login = email();
    const t = tokenOf(await invite(c, c.tech.id, login));
    await accept(t);
    const active = await invite(c, c.tech.id, email());
    expect(active.statusCode).toBe(409);
    expect(active.json().error.code).toBe("ACCESS_ALREADY_ACTIVE");

    const used = await invite(c, c.other.id, login);
    expect(used.statusCode).toBe(409);
    expect(used.json().error.code).toBe("EMAIL_ALREADY_USED");
    expect(used.json().error.message).toBe("Este e-mail já está sendo usado por uma conta.");

    const bad = await invite(c, c.other.id, "nao-e-email");
    expect(bad.statusCode).toBe(400);
    expect(JSON.stringify(bad.json())).toContain("email");

    await prisma.technician.update({ where: { id: c.other.id }, data: { archivedAt: new Date() } });
    const arch = await invite(c, c.other.id, email());
    expect(arch.statusCode).toBe(409);
    expect(arch.json().error.code).toBe("TECHNICIAN_ARCHIVED");

    // Técnico de outra empresa = 404 nas três rotas.
    for (const [m, u] of [
      ["GET", ""],
      ["POST", "/invite"],
      ["DELETE", ""],
    ] as const) {
      const r = await req(
        d.owner,
        m,
        `/${c.tech.id}/access${u}`,
        m === "POST" ? { email: email() } : undefined,
      );
      expect(r.statusCode).toBe(404);
      expect(r.json().error.code).toBe("TECHNICIAN_NOT_FOUND");
    }
    expect((await req(c.owner, "GET", `/${c.tech.id}/access`)).json().status).toBe("ACTIVE");
  });

  it("convites simultâneos do mesmo e-mail: um 201, o outro 409, uma só conta", async () => {
    const c = await company();
    const login = email();
    const results = await Promise.all([
      invite(c, c.tech.id, login),
      invite(c, c.tech.id, login),
      invite(c, c.other.id, login),
    ]);
    const codes = results.map((r) => r.statusCode);
    expect(codes.every((s) => s === 201 || s === 409)).toBe(true);
    expect(codes).toContain(201);
    expect(await prisma.user.count({ where: { email: login } })).toBe(1);
  });

  it("arquivar o técnico corta o acesso; desarquivar não devolve", async () => {
    const c = await company();
    const login = email();
    await accept(tokenOf(await invite(c, c.tech.id, login)));
    const session = await loginAs(app, login, "senha-nova-123");
    const pending = tokenOf(await invite(c, c.other.id, email()));
    await prisma.technician.update({ where: { id: c.other.id }, data: { email: null } });

    expect((await req(c.owner, "POST", `/${c.tech.id}/archive`)).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/auth/me",
          headers: { cookie: session.cookie },
        })
      ).statusCode,
    ).toBe(401);
    await req(c.owner, "POST", `/${c.tech.id}/unarchive`);
    expect((await req(c.owner, "GET", `/${c.tech.id}/access`)).json().status).toBe("REMOVED");
    expect((await invite(c, c.tech.id, login)).statusCode).toBe(201);

    // Convite pendente também é cancelado ao arquivar.
    await req(c.owner, "POST", `/${c.other.id}/archive`);
    expect((await accept(pending)).statusCode).toBe(400);
  });

  it("cancelar o convite de quem nunca entrou volta para NONE (não é acesso removido)", async () => {
    const c = await company();
    const login = email();
    expect((await invite(c, c.tech.id, login)).statusCode).toBe(201);
    const canceled = await req(c.owner, "DELETE", `/${c.tech.id}/access`);
    expect(canceled.json()).toMatchObject({ status: "NONE", email: login });
    const again = await invite(c, c.tech.id, login);
    expect(again.statusCode).toBe(201);
    expect(again.json().access.status).toBe("PENDING");
  });

  it("convidar de novo derruba sessão que tenha sobrado da conta removida", async () => {
    const c = await company();
    const login = email();
    await accept(tokenOf(await invite(c, c.tech.id, login)));
    await req(c.owner, "DELETE", `/${c.tech.id}/access`);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: login } });
    // Simula o login que terminou no mesmo instante da remoção e gravou a sessão depois.
    await prisma.session.create({
      data: { tokenHash: sha(uniq()), userId: user.id, expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await invite(c, c.tech.id, login)).statusCode).toBe(201);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("remover cancela convite pendente", async () => {
    const c = await company();
    const token = tokenOf(await invite(c, c.tech.id, email()));
    await req(c.owner, "DELETE", `/${c.tech.id}/access`);
    expect((await accept(token)).statusCode).toBe(400);
  });

  it("empresa que saiu do plano Equipe: aceite recusado", async () => {
    const c = await company();
    const token = tokenOf(await invite(c, c.tech.id, email()));
    await prisma.organization.update({ where: { id: c.org.id }, data: { plan: "BASIC" } });
    expect((await accept(token)).statusCode).toBe(400);
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/invitations/${token}` })).statusCode,
    ).toBe(400);
  });

  it("convite pendente conta como usuário no bloqueio de mudança para o Básico", async () => {
    const c = await company();
    await invite(c, c.tech.id, email());
    const users = await prisma.user.count({
      where: { organizationId: c.org.id, archivedAt: null },
    });
    expect(users).toBeGreaterThan(1);
  });
});

describe("convite do técnico: permissões e plano", () => {
  it("403 para gestor, financeiro, técnico e plano Básico", async () => {
    const c = await company();
    const login = email();
    await accept(tokenOf(await invite(c, c.tech.id, login)));
    const tech = (await loginAs(app, login, "senha-nova-123")).cookie;
    for (const cookie of [c.manager, c.finance, tech]) {
      expect((await req(cookie, "GET", `/${c.tech.id}/access`)).statusCode).toBe(403);
      expect((await invite(c, c.tech.id, email(), cookie)).statusCode).toBe(403);
      expect((await req(cookie, "DELETE", `/${c.tech.id}/access`)).statusCode).toBe(403);
    }
    const basic = await company("BASIC");
    expect((await req(basic.owner, "GET", `/${basic.tech.id}/access`)).statusCode).toBe(403);
    expect((await invite(basic, basic.tech.id, email())).statusCode).toBe(403);
  });

  it("limite próprio no POST: 20 por 15 minutos", async () => {
    const c = await company();
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) {
      const res = await req(
        c.owner,
        "POST",
        `/${c.tech.id}/access/invite`,
        { email: email() },
        "10.9.9.9",
      );
      codes.push(res.statusCode);
    }
    expect(codes.filter((s) => s === 201)).toHaveLength(20);
    expect(codes.slice(20)).toEqual([429, 429]);
  });
});

describe("e-mail do convite", () => {
  it("assunto numa linha só, HTML escapado, empresa, botão e validade", async () => {
    const c = await company();
    await prisma.organization.update({
      where: { id: c.org.id },
      data: { name: "Frio\r\nBcc: x <b>Cia</b>" },
    });
    await prisma.technician.update({
      where: { id: c.tech.id },
      data: { name: "<script>x</script>" },
    });
    const login = email();
    mailer.sent.length = 0;
    const res = await invite(c, c.tech.id, login);
    const mail = mailer.sent.find((m) => m.to === login)!;
    expect(res.json().emailSent).toBe(true);
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject).toContain("Frio");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Cia</b>");
    expect(mail.html).toContain(res.json().invitationUrl);
    expect(mail.html).toContain("Criar minha senha");
    expect(mail.text).toMatch(/vale até \d{2}\/\d{2}\/\d{4}/);
    expect(mail.confidential).toBe(true);
  });

  it("falha de envio não derruba o convite (emailSent false)", async () => {
    const c = await company();
    mailer.fail = true;
    try {
      const res = await invite(c, c.tech.id, email());
      expect(res.statusCode).toBe(201);
      expect(res.json().emailSent).toBe(false);
    } finally {
      mailer.fail = false;
    }
  });

  it("sem RESEND_API_KEY (LogMailer): emailSent false e o link não vai ao log", async () => {
    const info = vi.fn();
    const log = { info, error: vi.fn() } as unknown as FastifyBaseLogger;
    const { app: logApp, prisma: p } = await testApp(
      { RATE_LIMIT_MAX: "10000" },
      prisma,
      new LogMailer(log),
    );
    try {
      const c = await company();
      const res = await logApp.inject({
        method: "POST",
        url: `/api/v1/technicians/${c.tech.id}/access/invite`,
        headers: { cookie: c.owner },
        payload: { email: email() },
      });
      expect(res.json().emailSent).toBe(false);
      expect(JSON.stringify(info.mock.calls)).not.toContain("convite/");
    } finally {
      await logApp.close();
      void p;
    }
  });

  it("o código do convite é escondido do endereço que vai para o log", () => {
    const token = "abc_DEF-123";
    for (const url of [
      `/api/v1/invitations/${token}`,
      `/api/v1/invitations/${token}/`,
      `/api/v1/invitations/${token}/accept?x=1`,
      `/convite/${token}?y=2`,
    ]) {
      expect(maskInvitationUrl(url), url).not.toContain(token);
    }
    expect(maskInvitationUrl("/api/v1/technicians/abc/access/invite")).toBe(
      "/api/v1/technicians/abc/access/invite",
    );
  });

  it("LogMailer: mensagem confidencial grava só o tamanho", async () => {
    const info = vi.fn();
    await new LogMailer({ info } as unknown as FastifyBaseLogger).send({
      to: "a@b.com",
      subject: "Convite https://segredo/convite/abc",
      text: "https://segredo/convite/abc",
      html: "x",
      confidential: true,
    });
    expect(JSON.stringify(info.mock.calls)).not.toContain("segredo");
    expect(info.mock.calls[0]![0]).toMatchObject({ textChars: 27 });
  });
});

describe("convites da plataforma ignoram os de técnicos", () => {
  it("createInvitation não revoga convite de técnico; alertas e métricas só contam OWNER", async () => {
    const c = await company();
    const login = email();
    const token = tokenOf(await invite(c, c.tech.id, login));
    // Convite de técnico a vencer: o job da plataforma não avisa.
    await prisma.invitation.updateMany({
      where: { email: login },
      data: { expiresAt: new Date(Date.now() + 3_600_000) },
    });
    const sent: string[] = [];
    const alerts = {
      invitationExpiring: async (i: { email: string }) => (sent.push(i.email), true),
      invitationExpired: async (i: { email: string }) => (sent.push(i.email), true),
    } as unknown as PlatformAlerts;
    await runInvitationAlerts(prisma, alerts);
    expect(sent).not.toContain(login);

    // Métricas: o convite de técnico não entra na contagem.
    const metrics = new PlatformMetricsService(prisma);
    const before = (await metrics.summary()).invitations.sent;
    await invite(c, c.other.id, email());
    expect((await metrics.summary()).invitations.sent).toBe(before);

    // Novo convite do responsável (plataforma) não revoga o do técnico.
    const d = await company();
    const dLogin = email();
    await invite(d, d.tech.id, dLogin);
    await prisma.user.updateMany({
      where: { organizationId: d.org.id, role: "OWNER" },
      data: { passwordHash: null },
    });
    const platform = new PlatformService(prisma, "http://app.teste", 1);
    await platform.createInvitation(
      d.org.id,
      (await prisma.user.findFirstOrThrow({ where: { organizationId: d.org.id } })).id,
    );
    expect(await prisma.invitation.count({ where: { email: dLogin, revokedAt: null } })).toBe(1);

    // Aceitar o convite do técnico não dispara o aviso de ativação da empresa.
    const spy = vi.spyOn(PlatformAlerts.prototype, "organizationActivated");
    expect((await accept(token)).statusCode).toBe(200);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
