import { createHash, randomBytes } from "node:crypto";

/** Validade de qualquer convite (responsável da empresa ou técnico). */
export const INVITATION_DAYS = 7;

/** Token aleatório do link do convite. Só o hash dele vai para o banco. */
export const generateInvitationToken = () => randomBytes(32).toString("base64url");

/** Hash gravado em Invitation.tokenHash (o token em si nunca é guardado). */
export const hashInvitationToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Link público do convite, a partir do endereço do app. */
export const buildInvitationUrl = (appUrl: string, token: string) =>
  `${appUrl.replace(/\/$/, "")}/convite/${token}`;
