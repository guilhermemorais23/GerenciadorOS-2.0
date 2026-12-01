import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/database.js";
import {
  formatWorkOrderNumber,
  nextWorkOrderNumber,
} from "../src/modules/work-orders/work-order-number.js";
import { createTestOrganization, testPrisma } from "./helpers.js";

let prisma: PrismaClient;

beforeAll(() => {
  prisma = testPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function createOrder(organizationId: string, customerId: string) {
  return prisma.$transaction(async (tx) => {
    const number = await nextWorkOrderNumber(tx, organizationId);
    return tx.workOrder.create({
      data: {
        organizationId,
        customerId,
        number,
        title: "OS de teste",
        priority: "MEDIUM",
        status: "OPEN",
      },
    });
  });
}

async function orgWithCustomer(name: string) {
  const org = await createTestOrganization(prisma, name);
  const customer = await prisma.customer.create({
    data: { organizationId: org.id, type: "COMPANY", name: `Cliente de ${name}` },
  });
  return { org, customer };
}

describe("número sequencial de OS", () => {
  it("20 OS criadas ao mesmo tempo recebem números únicos de 1 a 20", async () => {
    const { org, customer } = await orgWithCustomer("Concorrência");
    const orders = await Promise.all(
      Array.from({ length: 20 }, () => createOrder(org.id, customer.id)),
    );
    const numbers = orders.map((o) => o.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("cada empresa tem sua própria sequência", async () => {
    const a = await orgWithCustomer("Empresa A");
    const b = await orgWithCustomer("Empresa B");
    await createOrder(a.org.id, a.customer.id);
    await createOrder(a.org.id, a.customer.id);
    const firstOfB = await createOrder(b.org.id, b.customer.id);
    expect(firstOfB.number).toBe(1);
  });

  it("se a criação da OS falhar, o número não é consumido", async () => {
    const { org, customer } = await orgWithCustomer("Rollback");
    await expect(
      prisma.$transaction(async (tx) => {
        await nextWorkOrderNumber(tx, org.id);
        await tx.workOrder.create({
          data: {
            organizationId: org.id,
            customerId: "cliente-inexistente",
            number: 999,
            title: "falha",
            priority: "LOW",
            status: "OPEN",
          },
        });
      }),
    ).rejects.toThrow();
    const next = await createOrder(org.id, customer.id);
    expect(next.number).toBe(1);
  });

  it("o banco recusa número duplicado na mesma empresa", async () => {
    const { org, customer } = await orgWithCustomer("Duplicidade");
    const data = {
      organizationId: org.id,
      customerId: customer.id,
      number: 7,
      title: "x",
      priority: "LOW",
      status: "OPEN",
    };
    await prisma.workOrder.create({ data });
    await expect(prisma.workOrder.create({ data })).rejects.toThrow();
  });

  it("formata para exibição", () => {
    expect(formatWorkOrderNumber(42)).toBe("OS-00042");
  });
});
