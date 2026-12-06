import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createPrismaClient } from "../database.js";
import { loadConfig } from "../config/env.js";
import { normalizeEmail } from "../shared/email.js";
import { hashPassword } from "../modules/auth/password.js";

const prompt = createInterface({ input: stdin, output: stdout });
const config = loadConfig();
const prisma = createPrismaClient(config.DATABASE_URL);

try {
  const name = (await prompt.question("Nome do dono da plataforma: ")).trim();
  const email = normalizeEmail(await prompt.question("E-mail: "));
  if (!name || !email) throw new Error("Nome e e-mail são obrigatórios.");
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new Error("Este e-mail já está sendo usado.");
  }
  if ((await prisma.user.count({ where: { role: "PLATFORM_ADMIN", archivedAt: null } })) > 0) {
    throw new Error("Já existe um dono da plataforma ativo.");
  }
  const password = randomBytes(24).toString("base64url");
  await prisma.user.create({
    data: {
      name,
      email,
      role: "PLATFORM_ADMIN",
      organizationId: null,
      passwordHash: await hashPassword(password),
    },
  });
  stdout.write(
    `\nAdministrador criado. Guarde esta senha agora; ela não será exibida novamente:\n${password}\n`,
  );
} catch (error) {
  stdout.write(`${error instanceof Error ? error.message : "Falha ao criar administrador."}\n`);
  process.exitCode = 1;
} finally {
  prompt.close();
  await prisma.$disconnect();
}
