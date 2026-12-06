import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/database.js";
import { createTestOrganization, testPrisma } from "./helpers.js";

let prisma: PrismaClient;
beforeAll(() => {
  prisma = testPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("regras de unicidade (multiempresa)", () => {
  it("mesmo CNPJ pode existir em empresas diferentes, mas não repetido na mesma", async () => {
    const a = await createTestOrganization(prisma, "A");
    const b = await createTestOrganization(prisma, "B");
    const customer = (organizationId: string) => ({
      organizationId,
      type: "COMPANY",
      name: "Cliente",
      document: "12345678000199",
    });
    await prisma.customer.create({ data: customer(a.id) });
    await expect(prisma.customer.create({ data: customer(b.id) })).resolves.toBeTruthy();
    await expect(prisma.customer.create({ data: customer(a.id) })).rejects.toThrow();
  });

  it("vários clientes sem documento são permitidos", async () => {
    const org = await createTestOrganization(prisma);
    for (const name of ["Sem doc 1", "Sem doc 2"]) {
      await prisma.customer.create({ data: { organizationId: org.id, type: "PERSON", name } });
    }
    expect(await prisma.customer.count({ where: { organizationId: org.id } })).toBe(2);
  });

  it("e-mail de usuário é único no sistema todo (login identifica a empresa pelo e-mail)", async () => {
    const a = await createTestOrganization(prisma, "A");
    const b = await createTestOrganization(prisma, "B");
    const user = (organizationId: string) => ({
      organizationId,
      name: "Ana",
      email: "ana@exemplo.test",
      role: "ADMIN",
    });
    await prisma.user.create({ data: user(a.id) });
    await expect(prisma.user.create({ data: user(b.id) })).rejects.toThrow();
    await expect(prisma.user.create({ data: user(a.id) })).rejects.toThrow();
  });

  it("não é possível apagar empresa que ainda tem dados (Restrict)", async () => {
    const org = await createTestOrganization(prisma);
    await prisma.service.create({ data: { organizationId: org.id, name: "Serviço" } });
    await expect(prisma.organization.delete({ where: { id: org.id } })).rejects.toThrow();
  });
});
