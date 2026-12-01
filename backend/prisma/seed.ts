// Seed de DESENVOLVIMENTO — dados 100% fictícios, apenas para demonstração local.
// Rodar:  npm run db:seed
// É idempotente: se a empresa demo já existir, não faz nada.
import "dotenv/config";
import { createPrismaClient } from "../src/database.js";
import { nextWorkOrderNumber } from "../src/modules/work-orders/work-order-number.js";

const DEMO_SLUG = "demo-techmanutencao";

async function main() {
  const prisma = createPrismaClient(process.env.DATABASE_URL ?? "file:./prisma/dev.db");
  try {
    const existing = await prisma.organization.findUnique({ where: { slug: DEMO_SLUG } });
    if (existing) {
      console.log(`Seed: empresa demo já existe (${existing.name}). Nada a fazer.`);
      return;
    }

    const org = await prisma.organization.create({
      data: { name: "TechManutenção (DEMO)", slug: DEMO_SLUG },
    });

    await prisma.user.create({
      data: {
        organizationId: org.id,
        name: "Administrador Demo",
        email: "admin@demo.local",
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
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error("Seed falhou:", err);
  process.exit(1);
});
