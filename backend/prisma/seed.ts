// Seed de DESENVOLVIMENTO — dados 100% fictícios, apenas para demonstração local.
// Rodar:  npm run db:seed
// É idempotente: se a empresa demo já existir, só garante que o admin demo tenha senha.
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { createPrismaClient, type PrismaClient } from "../src/database.js";
import { hashPassword, PASSWORD_MIN_LENGTH } from "../src/modules/auth/password.js";
import { nextWorkOrderNumber } from "../src/modules/work-orders/work-order-number.js";

const DEMO_SLUG = "demo-techmanutencao";
const DEMO_ADMIN_EMAIL = "admin@demo.local";

/**
 * Garante que o admin demo tenha senha. Usa SEED_ADMIN_PASSWORD do .env; se vazio,
 * gera uma senha aleatória e mostra UMA vez no terminal. Nenhuma senha fica no código.
 */
async function ensureDemoAdminPassword(prisma: PrismaClient) {
  const admin = await prisma.user.findUnique({ where: { email: DEMO_ADMIN_EMAIL } });
  if (!admin || admin.passwordHash) return;

  const fromEnv = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (fromEnv && fromEnv.length < PASSWORD_MIN_LENGTH) {
    throw new Error(
      `SEED_ADMIN_PASSWORD precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`,
    );
  }
  const password = fromEnv || randomBytes(12).toString("base64url");
  await prisma.user.update({
    where: { id: admin.id },
    data: { passwordHash: await hashPassword(password) },
  });
  console.log(`Seed: login demo -> e-mail: ${DEMO_ADMIN_EMAIL}`);
  console.log(
    fromEnv
      ? "Seed: senha definida a partir de SEED_ADMIN_PASSWORD (.env)."
      : `Seed: senha gerada (anote, não será mostrada de novo): ${password}`,
  );
}

/** Amanhã às `hour` horas no horário de Brasília (UTC-3). */
function tomorrowAt(hour: number): Date {
  const d = new Date(Date.now() + 86_400_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour + 3));
}

async function main() {
  const prisma = createPrismaClient(process.env.DATABASE_URL ?? "file:./prisma/dev.db");
  try {
    const existing = await prisma.organization.findUnique({ where: { slug: DEMO_SLUG } });
    if (existing) {
      console.log(`Seed: empresa demo já existe (${existing.name}).`);
      await ensureDemoAdminPassword(prisma);
      return;
    }

    const org = await prisma.organization.create({
      data: { name: "TechManutenção (DEMO)", slug: DEMO_SLUG },
    });

    await prisma.user.create({
      data: {
        organizationId: org.id,
        name: "Administrador Demo",
        email: DEMO_ADMIN_EMAIL,
        role: "OWNER",
      },
    });

    const [hospital, clinica, padaria] = await Promise.all(
      [
        { type: "COMPANY", name: "Hospital São Lucas (DEMO)", city: "Recife / PE" },
        { type: "COMPANY", name: "Clínica Vida (DEMO)", city: "Recife / PE" },
        { type: "COMPANY", name: "Padaria Central (DEMO)", city: "João Pessoa / PB" },
      ].map((c) => prisma.customer.create({ data: { ...c, organizationId: org.id } })),
    );

    const [carlos, mariana] = await Promise.all(
      [
        { name: "Carlos Silva (DEMO)", specialty: "Climatização", phone: "(00) 00000-0001" },
        { name: "Mariana Costa (DEMO)", specialty: "Elétrica", phone: "(00) 00000-0002" },
        { name: "Rafael Gomes (DEMO)", specialty: "Refrigeração", phone: "(00) 00000-0003" },
      ].map((t) => prisma.technician.create({ data: { ...t, organizationId: org.id } })),
    );

    const [preventiva, eletrica] = await Promise.all(
      [
        {
          name: "Manutenção preventiva de AC",
          category: "Climatização",
          estimatedMinutes: 120,
          basePriceCents: 25000,
        },
        {
          name: "Instalação elétrica",
          category: "Elétrica",
          estimatedMinutes: 180,
          basePriceCents: 40000,
        },
        {
          name: "Revisão de refrigerador",
          category: "Refrigeração",
          estimatedMinutes: 90,
          basePriceCents: 18000,
        },
      ].map((s) => prisma.service.create({ data: { ...s, organizationId: org.id } })),
    );

    const orders = [
      {
        customerId: hospital!.id,
        serviceId: preventiva!.id,
        technicianId: carlos!.id,
        title: "Manutenção preventiva de AC",
        priority: "HIGH",
        status: "IN_PROGRESS",
      },
      {
        customerId: clinica!.id,
        serviceId: eletrica!.id,
        technicianId: mariana!.id,
        title: "Instalação elétrica",
        priority: "MEDIUM",
        status: "SCHEDULED",
        // Agendada exige data: amanhã, 14h-17h (horário de Brasília).
        scheduledStart: tomorrowAt(14),
        scheduledEnd: tomorrowAt(17),
      },
      {
        customerId: padaria!.id,
        serviceId: null,
        technicianId: null,
        title: "Refrigerador não está gelando",
        priority: "LOW",
        status: "OPEN",
      },
    ];
    for (const order of orders) {
      await prisma.$transaction(async (tx) => {
        const number = await nextWorkOrderNumber(tx, org.id);
        await tx.workOrder.create({ data: { ...order, number, organizationId: org.id } });
      });
    }

    console.log(`Seed: empresa demo criada (${org.name}) com clientes, técnicos, serviços e OS.`);
    await ensureDemoAdminPassword(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error("Seed falhou:", err);
  process.exit(1);
});
