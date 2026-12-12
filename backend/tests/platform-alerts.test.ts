import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { runInvitationAlerts } from "../src/modules/alerts/invitation-alerts.job.js";
import { MemoryMailer } from "../src/modules/alerts/mailer.js";
import { PlatformAlerts } from "../src/modules/alerts/platform-alerts.js";
import {
  MAX_ERROR_EMAILS_PER_HOUR,
  maskSensitive,
  normalizeForGrouping,
} from "../src/modules/alerts/error-tracker.js";
import { loadConfig } from "../src/config/env.js";
import {
  createTestOrganization,
  createTestUser,
  loginAs,
  TEST_PASSWORD,
  testApp,
  testPrisma,
} from "./helpers.js";

// Alertas por e-mail ao dono da plataforma, painel de erros e métricas.

const ALERT_TO = "dono@plataforma.teste";
let app: FastifyInstance;
let prisma: PrismaClient;
let mailer: MemoryMailer;

beforeEach(async () => {
  mailer = new MemoryMailer();
  ({ app, prisma } = await testApp(
    { APP_URL: "http://app.teste", ALERT_EMAIL: ALERT_TO },
    testPrisma(),
    mailer,
  ));
});
afterEach(async () => {
  await app.close();
  await prisma.$disconnect();
});

const unique = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

async function adminCookie() {
  const email = `${unique("plat")}@teste.local`;
  await prisma.user.create({
    data: {
      name: "Dono",
      email,
      role: "PLATFORM_ADMIN",
      organizationId: null,
      passwordHash: await hashPassword(TEST_PASSWORD),
    },
  });
  return (await loginAs(app, email)).cookie;
}

async function createCompany(cookie: string, name = unique("Empresa")) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/platform/organizations",
    headers: { cookie },
    payload: {
      name,
      ownerName: "Ana Dona",
      ownerEmail: `${unique("dona")}@teste.local`,
      plan: "TEAM",
    },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return {
    name,
    organizationId: body.organization.id as string,
    token: String(body.invitationUrl).split("/convite/")[1]!,
  };
}

/** Espera um efeito assíncrono "dispara e esquece" acontecer (máx. ~2 s). */
async function waitFor(check: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 40; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condição não aconteceu a tempo");
}

describe("e-mail: empresa ativou o acesso", () => {
  it("avisa o dono da plataforma quando o convite é aceito", async () => {
    const cookie = await adminCookie();
    const company = await createCompany(cookie);
    expect(mailer.sent).toHaveLength(0);

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/invitations/${company.token}/accept`,
      payload: { password: "senha-nova-123" },
    });
    expect(res.statusCode).toBe(200);
    await waitFor(() => mailer.sent.length === 1);

    const mail = mailer.sent[0]!;
    expect(mail.to).toBe(ALERT_TO);
    expect(mail.subject).toBe(`✅ ${company.name} ativou o acesso`);
    expect(mail.text).toContain("Ana Dona");
    expect(mail.text).toContain(`http://app.teste/plataforma/empresas/${company.organizationId}`);
    // Nunca leva a senha nem o token no e-mail.
    expect(mail.text + mail.html).not.toContain("senha-nova-123");
    expect(mail.text + mail.html).not.toContain(company.token);
  });

  it("nome da empresa é escapado no HTML do e-mail", async () => {
    const cookie = await adminCookie();
    const company = await createCompany(cookie, `<b>Hack</b> ${unique("x")}`);
    await app.inject({
      method: "POST",
      url: `/api/v1/invitations/${company.token}/accept`,
      payload: { password: "senha-nova-123" },
    });
    await waitFor(() => mailer.sent.length === 1);
    expect(mailer.sent[0]!.html).toContain("&lt;b&gt;Hack&lt;/b&gt;");
    expect(mailer.sent[0]!.html).not.toContain("<b>Hack</b>");
  });
});

describe("e-mail: convites vencendo e vencidos", () => {
  it("avisa uma única vez quando vence em 24 h e uma única vez quando vence", async () => {
    const cookie = await adminCookie();
    const company = await createCompany(cookie);
    const invitation = await prisma.invitation.findFirstOrThrow({
      where: { organizationId: company.organizationId },
    });

    // Faltam 6 horas para vencer.
    const now = new Date(invitation.expiresAt.getTime() - 6 * 3_600_000);
    const first = await runInvitationAlerts(prisma, app.platformAlerts, now);
    expect(first.expiring).toBeGreaterThanOrEqual(1);
    const expiringMails = mailer.sent.filter((m) => m.subject.includes(company.name));
    expect(expiringMails).toHaveLength(1);
    expect(expiringMails[0]!.subject).toBe(`⚠️ Convite de ${company.name} vence em breve`);

    // Rodar de novo não repete.
    await runInvitationAlerts(prisma, app.platformAlerts, now);
    expect(mailer.sent.filter((m) => m.subject.includes(company.name))).toHaveLength(1);

    // Depois de vencer: um aviso de vencido, também só uma vez.
    const later = new Date(invitation.expiresAt.getTime() + 60_000);
    await runInvitationAlerts(prisma, app.platformAlerts, later);
    await runInvitationAlerts(prisma, app.platformAlerts, later);
    const all = mailer.sent.filter((m) => m.subject.includes(company.name));
    expect(all.map((m) => m.subject)).toEqual([
      `⚠️ Convite de ${company.name} vence em breve`,
      `⏰ Convite de ${company.name} venceu sem uso`,
    ]);
  });

  it("convite aceito, revogado ou de empresa suspensa não gera aviso", async () => {
    const cookie = await adminCookie();
    const accepted = await createCompany(cookie);
    await app.inject({
      method: "POST",
      url: `/api/v1/invitations/${accepted.token}/accept`,
      payload: { password: "senha-nova-123" },
    });
    const revoked = await createCompany(cookie);
    await app.inject({
      method: "POST",
      url: `/api/v1/platform/organizations/${revoked.organizationId}/invitations`,
      headers: { cookie },
    });
    const suspended = await createCompany(cookie);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/organizations/${suspended.organizationId}`,
      headers: { cookie },
      payload: { status: "SUSPENDED" },
    });

    // Muito depois do vencimento de todos.
    const farFuture = new Date(Date.now() + 30 * 24 * 3_600_000);
    await runInvitationAlerts(prisma, app.platformAlerts, farFuture);
    const subjects = mailer.sent.map((m) => m.subject);
    expect(subjects.some((s) => s.includes(accepted.name) && s.includes("Convite"))).toBe(false);
    expect(subjects.some((s) => s.includes(suspended.name))).toBe(false);
    // Da empresa com link novo: só o link NOVO (não revogado) gera aviso de vencido.
    expect(subjects.filter((s) => s.includes(revoked.name) && s.includes("venceu"))).toHaveLength(
      1,
    );
  });
});

describe("painel de erros", () => {
  it("erro 500 é registrado agrupado, avisa uma vez e reabre ao voltar depois de resolvido", async () => {
    const message = `falha de teste ${unique("x")}`;
    app.get("/api/v1/test-boom", async () => {
      throw new Error(message);
    });

    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: "GET", url: "/api/v1/test-boom" });
      expect(res.statusCode).toBe(500);
      // A resposta ao usuário nunca mostra a mensagem interna.
      expect(res.body).not.toContain(message);
    }
    await waitFor(async () => {
      const row = await prisma.systemError.findFirst({ where: { message } });
      return row?.count === 3;
    });
    expect(mailer.sent.filter((m) => m.subject.startsWith("🔴"))).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toBe("🔴 Novo erro no sistema: GET /api/v1/test-boom");

    // Dono da plataforma vê na lista e marca como resolvido.
    const cookie = await adminCookie();
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/errors?status=open",
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const item = list.json().items.find((i: { message: string }) => i.message === message);
    expect(item).toMatchObject({ method: "GET", route: "/api/v1/test-boom", count: 3 });
    expect(item.fingerprint).toBeUndefined();

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/platform/errors/${item.id}`,
      headers: { cookie },
    });
    expect(detail.json().stack).toContain(message);
    expect(detail.json().fingerprint).toBeUndefined();

    const resolved = await app.inject({
      method: "POST",
      url: `/api/v1/platform/errors/${item.id}/resolve`,
      headers: { cookie },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().resolvedAt).not.toBeNull();

    // O erro volta: reabre e avisa de novo.
    await app.inject({ method: "GET", url: "/api/v1/test-boom" });
    await waitFor(() => mailer.sent.filter((m) => m.subject.startsWith("🔴")).length === 2);
    expect(mailer.sent.at(-1)!.subject).toBe("🔴 Erro voltou a acontecer: GET /api/v1/test-boom");
    const row = await prisma.systemError.findFirstOrThrow({ where: { message } });
    expect(row.resolvedAt).toBeNull();
    expect(row.count).toBe(4);
  });

  it("erros 4xx (validação, não encontrado) não entram no painel", async () => {
    const before = await prisma.systemError.count();
    await app.inject({ method: "GET", url: "/api/v1/rota-que-nao-existe" });
    await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: {} });
    await new Promise((r) => setTimeout(r, 100));
    expect(await prisma.systemError.count()).toBe(before);
  });

  it("só o dono da plataforma acessa erros e métricas", async () => {
    const org = await createTestOrganization(prisma);
    const owner = await createTestUser(prisma, org.id, { role: "OWNER" });
    const { cookie } = await loginAs(app, owner.email);
    for (const url of ["/api/v1/platform/errors", "/api/v1/platform/metrics"]) {
      expect((await app.inject({ method: "GET", url, headers: { cookie } })).statusCode).toBe(403);
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    }
  });
});

describe("métricas", () => {
  it("conta empresas novas, planos, convites e uso por empresa", async () => {
    const cookie = await adminCookie();
    const get = async () =>
      (
        await app.inject({ method: "GET", url: "/api/v1/platform/metrics", headers: { cookie } })
      ).json();

    const before = await get();
    const company = await createCompany(cookie);
    await app.inject({
      method: "POST",
      url: `/api/v1/invitations/${company.token}/accept`,
      payload: { password: "senha-nova-123" },
    });
    const after = await get();

    expect(after.companiesPerMonth).toHaveLength(6);
    const current = (m: { count: number }[]) => m.at(-1)!.count;
    expect(current(after.companiesPerMonth)).toBe(current(before.companiesPerMonth) + 1);
    expect(after.plans.team).toBe(before.plans.team + 1);
    expect(after.invitations.sent).toBe(before.invitations.sent + 1);
    expect(after.invitations.accepted).toBe(before.invitations.accepted + 1);
    expect(after.invitations.avgHoursToAccept).not.toBeNull();

    const usage = after.usage.find((u: { id: string }) => u.id === company.organizationId);
    expect(usage).toMatchObject({ name: company.name, workOrdersThisMonth: 0, inactive: false });
    expect(usage.lastAccessAt).not.toBeNull();
    // Não vaza dado de trabalho.
    expect(JSON.stringify(after)).not.toMatch(/passwordHash|customer/i);
  });

  it("empresa ativa sem acesso há 14 dias aparece como parada", async () => {
    const cookie = await adminCookie();
    const org = await createTestOrganization(prisma, unique("Parada"));
    const user = await createTestUser(prisma, org.id, { role: "OWNER" });
    const old = new Date(Date.now() - 20 * 24 * 3_600_000);
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: old } });

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/platform/metrics",
      headers: { cookie },
    });
    const usage = res.json().usage.find((u: { id: string }) => u.id === org.id);
    expect(usage.inactive).toBe(true);
  });
});

describe("proteções do registro de erros e dos alertas", () => {
  it("mascara e-mail, hash e token; agrupa mensagens que só mudam números/ids", () => {
    const masked = maskSensitive(
      'Unique constraint on email "ana@empresa.com.br" hash $argon2id$v=19$abc ' +
        `token ${"a".repeat(64)} tk ${"Z9_-".repeat(12)}`,
    );
    expect(masked).not.toContain("ana@empresa.com.br");
    expect(masked).not.toContain("$argon2id");
    expect(masked).not.toContain("a".repeat(64));
    expect(masked).toContain("[email]");
    expect(masked).toContain("[hash]");
    expect(masked).toContain("[token]");
    expect(normalizeForGrouping("OS 123 não achada (cm1abcdefghijklmnopqrstu)")).toBe(
      normalizeForGrouping("OS 987 não achada (cm9zyxwvutsrqponmlkjihgf)"),
    );
  });

  it("erro com dado sensível é gravado mascarado e variações viram um grupo só", async () => {
    const tag = unique("grupo");
    let n = 0;
    app.get("/api/v1/test-sensitive", async () => {
      n++;
      throw new Error(`${tag} falhou para cliente${n}@empresa.com id ${n * 1000}`);
    });
    for (let i = 0; i < 3; i++) await app.inject({ method: "GET", url: "/api/v1/test-sensitive" });
    await waitFor(async () => {
      const rows = await prisma.systemError.findMany({ where: { message: { contains: tag } } });
      return rows.length === 1 && rows[0]!.count === 3;
    });
    const row = await prisma.systemError.findFirstOrThrow({
      where: { message: { contains: tag } },
    });
    expect(row.message).not.toMatch(/@empresa\.com/);
    expect(row.stack ?? "").not.toMatch(/@empresa\.com/);
  });

  it("limita e-mails de erro por hora (erros novos continuam no painel)", async () => {
    const tag = unique("limite");
    let n = 0;
    app.get("/api/v1/test-flood", async () => {
      n++;
      // Nome do erro muda a cada vez: cada um vira um grupo novo.
      const err = new Error(`${tag}`);
      err.name = `FloodError${"x".repeat(n)}`;
      throw err;
    });
    for (let i = 0; i < MAX_ERROR_EMAILS_PER_HOUR + 5; i++) {
      await app.inject({ method: "GET", url: "/api/v1/test-flood" });
    }
    await waitFor(
      async () =>
        (await prisma.systemError.count({ where: { message: tag } })) ===
        MAX_ERROR_EMAILS_PER_HOUR + 5,
    );
    expect(mailer.sent.filter((m) => m.subject.startsWith("🔴"))).toHaveLength(
      MAX_ERROR_EMAILS_PER_HOUR,
    );
  });

  it("limpeza apaga só grupos resolvidos há mais de 90 dias", async () => {
    const old = await prisma.systemError.create({
      data: {
        fingerprint: unique("fp-old"),
        method: "GET",
        route: "/x",
        errorName: "Error",
        message: "antigo",
        resolvedAt: new Date(Date.now() - 100 * 24 * 3_600_000),
      },
    });
    const open = await prisma.systemError.create({
      data: {
        fingerprint: unique("fp-open"),
        method: "GET",
        route: "/x",
        errorName: "Error",
        message: "aberto",
      },
    });
    await app.errorTracker.purgeOldResolved();
    expect(await prisma.systemError.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.systemError.findUnique({ where: { id: open.id } })).not.toBeNull();
  });

  it("se o e-mail do convite falhar, o aviso é tentado de novo na próxima verificação", async () => {
    const cookie = await adminCookie();
    const company = await createCompany(cookie);
    const invitation = await prisma.invitation.findFirstOrThrow({
      where: { organizationId: company.organizationId },
    });
    const now = new Date(invitation.expiresAt.getTime() - 3_600_000);

    const failing = new PlatformAlerts(
      { send: async () => Promise.reject(new Error("fora do ar")) },
      ALERT_TO,
      "http://app.teste",
      app.log,
    );
    await runInvitationAlerts(prisma, failing, now);
    const afterFail = await prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
    expect(afterFail.expiringAlertSentAt).toBeNull();

    await runInvitationAlerts(prisma, app.platformAlerts, now);
    expect(mailer.sent.filter((m) => m.subject.includes(company.name))).toHaveLength(1);
  });

  it("quebra de linha no nome da empresa não entra no assunto", async () => {
    const cookie = await adminCookie();
    const company = await createCompany(cookie, `Linha1\nBcc: x ${unique("n")}`);
    await app.inject({
      method: "POST",
      url: `/api/v1/invitations/${company.token}/accept`,
      payload: { password: "senha-nova-123" },
    });
    await waitFor(() => mailer.sent.length === 1);
    expect(mailer.sent[0]!.subject).not.toMatch(/[\r\n]/);
  });

  it("em produção, ALERT_EMAIL sem RESEND_API_KEY impede o servidor de subir", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        DATABASE_URL: "file:/data/x.db",
        ALERT_EMAIL: "a@b.com",
      }),
    ).toThrow(/RESEND_API_KEY/);
  });
});
