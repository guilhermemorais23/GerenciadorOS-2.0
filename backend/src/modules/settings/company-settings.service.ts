import { z } from "zod";
import type { PrismaClient } from "../../database.js";
import { companyContactFields } from "./report-settings.service.js";

/** Sem caracteres de controle (quebra de linha, tab, nulo...): bagunçam PDF, e-mail e histórico. */
const NO_CONTROL_CHARS = /^[^\p{Cc}]*$/u;
const NO_CONTROL_MESSAGE = "Não use quebra de linha nem caracteres de controle no nome.";

/** Nome da pessoa: 1 a 120 caracteres, sem espaços nas pontas nem caracteres de controle. */
const personName = z
  .string({ error: "Informe o seu nome." })
  .trim()
  .min(1, "Informe o seu nome.")
  .max(120, "Use no máximo 120 caracteres.")
  .regex(NO_CONTROL_CHARS, NO_CONTROL_MESSAGE);

/**
 * PATCH /settings/company. Campos desconhecidos (plan, status, slug...) são descartados pelo
 * Zod, então nunca chegam ao banco. O slug não muda quando o nome muda (é parte do endereço).
 */
export const updateCompanySchema = z
  .object({
    name: z
      .string({ error: "Informe o nome da empresa." })
      .trim()
      .min(2, "O nome precisa ter pelo menos 2 caracteres.")
      .max(120, "Use no máximo 120 caracteres.")
      .regex(NO_CONTROL_CHARS, NO_CONTROL_MESSAGE)
      .optional(),
    ...companyContactFields,
    // Nome da pessoa logada (boas-vindas). Grava só no usuário da sessão.
    userName: personName.optional(),
    // Encerra as boas-vindas do primeiro acesso (idempotente).
    finishSetup: z.literal(true, { error: "Use true." }).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nada para alterar.");
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

const select = {
  name: true,
  document: true,
  phone: true,
  email: true,
  address: true,
  logoKey: true,
  setupCompletedAt: true,
} as const;

const userSelect = { name: true } as const;

/** Configurações › Empresa e boas-vindas. Sempre da empresa da sessão. */
export class CompanySettingsService {
  constructor(private readonly prisma: PrismaClient) {}

  private toApi(
    row: {
      name: string;
      document: string | null;
      phone: string | null;
      email: string | null;
      address: string | null;
      logoKey: string | null;
      setupCompletedAt: Date | null;
    },
    userName: string,
  ) {
    return {
      name: row.name,
      document: row.document,
      phone: row.phone,
      email: row.email,
      address: row.address,
      userName,
      hasLogo: row.logoKey !== null,
      // Quem chega aqui tem settings:manage, então basta olhar se as boas-vindas já foram feitas.
      needsSetup: row.setupCompletedAt === null,
    };
  }

  async get(organizationId: string, userId: string) {
    const [org, user] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select }),
      this.prisma.user.findFirstOrThrow({
        where: { id: userId, organizationId },
        select: userSelect,
      }),
    ]);
    return this.toApi(org, user.name);
  }

  async update(organizationId: string, userId: string, input: UpdateCompanyInput) {
    const { name, document, phone, email, address, finishSetup, userName } = input;
    const current = finishSetup
      ? await this.prisma.organization.findUniqueOrThrow({
          where: { id: organizationId },
          select: { setupCompletedAt: true },
        })
      : null;
    // Empresa e nome da pessoa na mesma transação: se um falhar, nada é gravado.
    await this.prisma.$transaction(async (tx) => {
      if (userName !== undefined) {
        // Só o usuário da sessão (e da empresa da sessão), nunca um id vindo do corpo.
        await tx.user.updateMany({
          where: { id: userId, organizationId },
          data: { name: userName },
        });
      }
      await tx.organization.update({
        where: { id: organizationId },
        data: {
          name,
          document,
          phone,
          email,
          address,
          // Só grava na primeira vez: repetir o pedido não muda a data.
          ...(finishSetup && current?.setupCompletedAt === null
            ? { setupCompletedAt: new Date() }
            : {}),
        },
      });
    });
    return this.get(organizationId, userId);
  }
}
