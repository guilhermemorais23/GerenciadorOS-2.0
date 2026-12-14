import type { PrismaClient } from "../../database.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Empresa sem nenhum acesso há este tanto de dias aparece como "parada". */
export const INACTIVE_DAYS = 14;
/** Quantos meses aparecem no gráfico de empresas novas. */
const MONTHS = 6;

/** "2026-12" — chave do mês no fuso de Brasília. */
function monthKey(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}`;
}

/** Últimas N chaves de mês, da mais antiga para a atual. */
function lastMonths(now: Date, count: number) {
  const [year, month] = monthKey(now).split("-").map(Number) as [number, number];
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

/** Início do mês atual (meia-noite de Brasília, UTC-3) como Date. */
function startOfCurrentMonth(now: Date) {
  const [year, month] = monthKey(now).split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1, 1, 3));
}

/**
 * Números do negócio para o dono da plataforma. Só contagens e nomes de empresa —
 * nunca dados de trabalho (clientes, conteúdo de OS).
 */
export class PlatformMetricsService {
  constructor(private readonly prisma: PrismaClient) {}

  async summary(now = new Date()) {
    const months = lastMonths(now, MONTHS);
    const firstMonthStart = new Date(`${months[0]}-01T03:00:00.000Z`);
    const monthStart = startOfCurrentMonth(now);
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
    const inactiveSince = new Date(now.getTime() - INACTIVE_DAYS * DAY_MS);

    const [
      recentOrgs,
      plans,
      timeClock,
      invitationsSent,
      acceptedInvitations,
      expiredUnused,
      organizations,
      lastLogins,
      workOrdersThisMonth,
      openErrors,
      recentErrors,
    ] = await Promise.all([
      this.prisma.organization.findMany({
        where: { createdAt: { gte: firstMonthStart } },
        select: { createdAt: true },
      }),
      this.prisma.organization.groupBy({ by: ["plan"], _count: { _all: true } }),
      this.prisma.organizationAddon.count({ where: { addon: "TIME_CLOCK" } }),
      // Só convites do responsável da empresa; os de técnicos não entram nos números.
      this.prisma.invitation.count({ where: { role: "OWNER" } }),
      this.prisma.invitation.findMany({
        where: { role: "OWNER", usedAt: { not: null } },
        select: { createdAt: true, usedAt: true },
      }),
      this.prisma.invitation.count({
        where: { role: "OWNER", usedAt: null, revokedAt: null, expiresAt: { lte: now } },
      }),
      this.prisma.organization.findMany({
        select: { id: true, name: true, plan: true, status: true, createdAt: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.user.groupBy({
        by: ["organizationId"],
        where: { organizationId: { not: null } },
        _max: { lastLoginAt: true },
      }),
      this.prisma.workOrder.groupBy({
        by: ["organizationId"],
        where: { createdAt: { gte: monthStart } },
        _count: { _all: true },
      }),
      this.prisma.systemError.count({ where: { resolvedAt: null } }),
      this.prisma.systemError.aggregate({
        where: { lastSeenAt: { gte: sevenDaysAgo } },
        _count: { _all: true },
        _sum: { count: true },
      }),
    ]);

    // Empresas novas por mês.
    const perMonth = new Map(months.map((m) => [m, 0]));
    for (const org of recentOrgs) {
      const key = monthKey(org.createdAt);
      if (perMonth.has(key)) perMonth.set(key, perMonth.get(key)! + 1);
    }

    // Tempo médio entre o convite e a ativação, em horas.
    const acceptedHours = acceptedInvitations.map(
      (i) => (i.usedAt!.getTime() - i.createdAt.getTime()) / 3_600_000,
    );
    const avgHoursToAccept = acceptedHours.length
      ? Math.round((acceptedHours.reduce((a, b) => a + b, 0) / acceptedHours.length) * 10) / 10
      : null;

    // Uso por empresa: OS do mês e último acesso de qualquer usuário.
    const lastLoginByOrg = new Map(lastLogins.map((l) => [l.organizationId!, l._max.lastLoginAt]));
    const workOrdersByOrg = new Map(
      workOrdersThisMonth.map((w) => [w.organizationId, w._count._all]),
    );
    const usage = organizations.map((org) => {
      const lastAccessAt = lastLoginByOrg.get(org.id) ?? null;
      return {
        id: org.id,
        name: org.name,
        plan: org.plan,
        status: org.status,
        workOrdersThisMonth: workOrdersByOrg.get(org.id) ?? 0,
        lastAccessAt,
        // Só empresas ativas podem estar "paradas"; nunca acessou e criada há 14+ dias também conta.
        inactive:
          org.status === "ACTIVE" &&
          (lastAccessAt ? lastAccessAt < inactiveSince : org.createdAt < inactiveSince),
      };
    });

    const planCount = (plan: string) => plans.find((p) => p.plan === plan)?._count._all ?? 0;

    return {
      generatedAt: now,
      companiesPerMonth: months.map((month) => ({ month, count: perMonth.get(month)! })),
      plans: { basic: planCount("BASIC"), team: planCount("TEAM"), withTimeClock: timeClock },
      invitations: {
        sent: invitationsSent,
        accepted: acceptedInvitations.length,
        expiredUnused,
        avgHoursToAccept,
      },
      usage,
      inactiveDays: INACTIVE_DAYS,
      errors: {
        open: openErrors,
        groupsLast7Days: recentErrors._count._all,
        occurrencesLast7Days: recentErrors._sum.count ?? 0,
      },
    };
  }
}
