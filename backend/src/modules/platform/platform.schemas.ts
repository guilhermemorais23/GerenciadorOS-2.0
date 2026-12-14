import { z } from "zod";
import { ADDONS, PLANS } from "../../shared/plans.js";

const email = z.string().trim().email().max(254);
/** Nome de pessoa/empresa: sem espaços nas pontas, 1 a 120 caracteres. */
export const name = z.string().trim().min(1).max(120);

export const createOrganizationSchema = z.object({
  name,
  ownerName: name,
  ownerEmail: email,
  plan: z.enum(PLANS),
  addons: z.array(z.enum(ADDONS)).default([]),
});

export const updateOrganizationSchema = z
  .object({
    name: name.optional(),
    plan: z.enum(PLANS).optional(),
    addons: z.array(z.enum(ADDONS)).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

export const listOrganizationsSchema = z.object({
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// Tokens malformados caem no mesmo caminho de erro que tokens inexistentes/expirados.
export const invitationTokenParamsSchema = z.object({
  token: z.string().min(32).max(200).catch("invalid-invitation-token"),
});
export const acceptInvitationSchema = z.object({
  name: name.optional(),
  password: z.string().min(8).max(128),
});

export const listErrorsSchema = z.object({
  status: z.enum(["open", "resolved", "all"]).default("open"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
