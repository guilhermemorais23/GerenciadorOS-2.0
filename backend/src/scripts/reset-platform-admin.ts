import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createPrismaClient } from "../database.js";
import { loadConfig } from "../config/env.js";
import { normalizeEmail } from "../shared/email.js";
import { hashPassword } from "../modules/auth/password.js";

const prompt = createInterface({ input: stdin, output: stdout });
const prisma = createPrismaClient(loadConfig().DATABASE_URL);

try {
  const email = normalizeEmail(await prompt.question("E-mail do dono da plataforma: "));
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, role: true, organizationId: true },
  });
  if (!user || user.role !== "PLATFORM_ADMIN" || user.organizationId !== null) {
    throw new Error("Não foi encontrado um dono da plataforma para este e-mail.");
  }
  const password = randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(password);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
  ]);
  stdout.write(
    `\nSenha redefinida. Guarde esta senha agora; ela não será exibida novamente:\n${password}\n`,
  );
} catch (error) {
  stdout.write(`${error instanceof Error ? error.message : "Falha ao redefinir a senha."}\n`);
  process.exitCode = 1;
} finally {
  prompt.close();
  await prisma.$disconnect();
}
