// Seed de DESENVOLVIMENTO — dados 100% fictícios, apenas para demonstração local.
// Rodar:  npm run db:seed
// É idempotente: se a empresa demo já existir, só garante que o admin demo tenha senha.
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { createPrismaClient, type PrismaClient } from "../src/database.js";
import { hashPassword, PASSWORD_MIN_LENGTH } from "../src/modules/auth/password.js";
import { nextWorkOrderNumber } from "../src/modules/work-orders/work-order-number.js";
import { createWorkOrderReceivables } from "../src/modules/finance/receivable-sync.js";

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

/** Amanhã ("AAAA-MM-DD") no horário de Brasília (UTC-3): a data da OS não tem hora. */
function tomorrowDay(): string {
  return new Date(Date.now() + 86_400_000 - 3 * 3_600_000).toISOString().slice(0, 10);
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

    const admin = await prisma.user.create({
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

    const [preventiva, eletrica, refrigerador] = await Promise.all(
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

    /** Item da OS copiado do serviço (preço do cadastro), como a tela faz. */
    const itemOf = (service: { id: string; name: string; basePriceCents: number }, qty = 1) => ({
      kind: "SERVICE",
      serviceId: service.id,
      description: service.name,
      quantityMilli: qty * 1000,
      unitPriceCents: service.basePriceCents,
      totalCents: service.basePriceCents * qty,
    });
    // Fase F: a OS em andamento foi aberta direto (nasce aprovada); a agendada veio do
    // orçamento ORC-00001 (aprovado); o ORC-00002 fica em rascunho, esperando o cliente.
    const approved = {
      quoteStatus: "APPROVED",
      quoteApprovedAt: new Date(),
      quoteApprovedById: admin.id,
    };
    const orders = [
      {
        customerId: hospital!.id,
        serviceId: preventiva!.id,
        technicianId: carlos!.id,
        title: "Manutenção preventiva de AC",
        priority: "HIGH",
        status: "IN_PROGRESS",
        ...approved,
        items: [itemOf(preventiva!, 2)],
        fromQuote: false,
      },
      {
        customerId: clinica!.id,
        serviceId: eletrica!.id,
        technicianId: mariana!.id,
        title: "Instalação elétrica",
        priority: "MEDIUM",
        status: "SCHEDULED",
        // Agendada exige data: amanhã (só o dia, sem hora).
        scheduledDate: tomorrowDay(),
        ...approved,
        items: [itemOf(eletrica!)],
        // Veio do orçamento ORC-00001 (criado logo abaixo, já aprovado).
        fromQuote: true,
      },
    ];
    // Orçamentos (cadastro próprio): ORC-00001 aprovado (virou a OS agendada) e ORC-00002 em
    // rascunho. O contador da empresa acompanha (quoteSeq).
    const quoteItems = (items: ReturnType<typeof itemOf>[]) => ({
      create: items.map((item, position) => ({ ...item, position, organizationId: org.id })),
    });
    const approvedQuote = await prisma.quote.create({
      data: {
        organizationId: org.id,
        number: 1,
        customerId: clinica!.id,
        status: "APPROVED",
        approvedAt: new Date(),
        totalCents: eletrica!.basePriceCents,
        items: quoteItems([itemOf(eletrica!)]),
        events: {
          create: [
            { organizationId: org.id, userId: admin.id, userName: admin.name, type: "CREATED" },
            { organizationId: org.id, userId: admin.id, userName: admin.name, type: "APPROVED" },
          ],
        },
      },
    });
    await prisma.quote.create({
      data: {
        organizationId: org.id,
        number: 2,
        customerId: padaria!.id,
        status: "DRAFT",
        notes: "Refrigerador não está gelando",
        totalCents: refrigerador!.basePriceCents,
        items: quoteItems([itemOf(refrigerador!)]),
        events: {
          create: [
            { organizationId: org.id, userId: admin.id, userName: admin.name, type: "CREATED" },
          ],
        },
      },
    });
    await prisma.organization.update({ where: { id: org.id }, data: { quoteSeq: 2 } });

    for (const { items, fromQuote, ...order } of orders) {
      await prisma.$transaction(async (tx) => {
        const number = await nextWorkOrderNumber(tx, org.id);
        const created = await tx.workOrder.create({
          data: {
            ...order,
            ...(fromQuote ? { quoteId: approvedQuote.id } : {}),
            number,
            organizationId: org.id,
            // Total da OS = soma dos itens (como o servidor calcula).
            totalCents: items.reduce((sum, item) => sum + item.totalCents, 0),
            items: {
              create: items.map((item, position) => ({
                ...item,
                position,
                organizationId: org.id,
              })),
            },
          },
          select: { id: true },
        });
        // Cobrança à vista da OS (Fase H), como a Nova OS faz.
        await createWorkOrderReceivables(tx, org.id, created.id, undefined);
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
