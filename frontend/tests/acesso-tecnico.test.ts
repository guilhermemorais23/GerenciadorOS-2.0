// Testes das regras puras do acesso do técnico (lib/acesso-tecnico.ts).
import { describe, expect, it } from "vitest";
import {
  accessActionLabel,
  accessPaths,
  accessSummary,
  emailSentNotice,
  fullInvitationUrl,
  inviteEmailError,
  isPendingInvite,
  whatsappInviteUrl,
  type TechnicianAccess,
} from "../lib/acesso-tecnico";

const base: TechnicianAccess = { status: "NONE", email: null, expiresAt: null, lastLoginAt: null };

describe("caminhos da API", () => {
  it("monta as três rotas com o id codificado", () => {
    expect(accessPaths("a/b")).toEqual({
      get: "/api/v1/technicians/a%2Fb/access",
      invite: "/api/v1/technicians/a%2Fb/access/invite",
      remove: "/api/v1/technicians/a%2Fb/access",
    });
  });
});

describe("texto do botão de convidar", () => {
  it("muda conforme o estado", () => {
    expect(accessActionLabel("NONE")).toBe("Convidar técnico");
    expect(accessActionLabel("EXPIRED")).toBe("Gerar novo convite");
    expect(accessActionLabel("REMOVED")).toBe("Liberar acesso de novo");
    expect(accessActionLabel("PENDING")).toBe("Gerar novo link");
  });
});

describe("resumo do estado", () => {
  it("pendente cita o e-mail e a validade", () => {
    const text = accessSummary({
      ...base,
      status: "PENDING",
      email: "a@b.com",
      expiresAt: "2026-12-20T15:00:00.000Z",
    });
    expect(text).toContain("a@b.com");
    expect(text).toContain("esperando");
    expect(text).toContain("vale até");
  });
  it("ativo cita o login e o último acesso (ou que nunca entrou)", () => {
    expect(accessSummary({ ...base, status: "ACTIVE", email: "a@b.com" })).toContain(
      "ainda não entrou",
    );
    expect(
      accessSummary({
        ...base,
        status: "ACTIVE",
        email: "a@b.com",
        lastLoginAt: "2026-12-10T12:00:00.000Z",
      }),
    ).toContain("Último acesso");
  });
  it("sem acesso, vencido e removido têm frases próprias", () => {
    expect(accessSummary(base)).toContain("não tem acesso");
    expect(accessSummary({ ...base, status: "EXPIRED" })).toContain("venceu");
    expect(accessSummary({ ...base, status: "REMOVED" })).toContain("removido");
  });
});

describe("isPendingInvite", () => {
  it("só PENDING", () => {
    expect(isPendingInvite({ ...base, status: "PENDING" })).toBe(true);
    expect(isPendingInvite({ ...base, status: "ACTIVE" })).toBe(false);
  });
});

describe("link do convite", () => {
  it("devolve o link absoluto como veio e completa o relativo com a origem", () => {
    expect(fullInvitationUrl("https://x.com/convite/t", "https://app.com")).toBe(
      "https://x.com/convite/t",
    );
    expect(fullInvitationUrl("/convite/t", "https://app.com")).toBe("https://app.com/convite/t");
  });
});

describe("WhatsApp", () => {
  it("usa 55 + só dígitos e a mensagem codificada", () => {
    const url = whatsappInviteUrl("(11) 91234-5678", "https://x.com/convite/t", "Ana", "Oficina");
    expect(url).not.toBeNull();
    expect(url!.startsWith("https://wa.me/5511912345678?text=")).toBe(true);
    expect(decodeURIComponent(url!.split("text=")[1])).toContain("https://x.com/convite/t");
    expect(decodeURIComponent(url!.split("text=")[1])).toContain("Oficina");
  });
  it("não repete o 55 e some sem telefone válido", () => {
    expect(
      whatsappInviteUrl("5511912345678", "l", "A", "E")!.startsWith("https://wa.me/5511912345678?"),
    ).toBe(true);
    expect(whatsappInviteUrl("", "l", "A", "E")).toBeNull();
    expect(whatsappInviteUrl("123", "l", "A", "E")).toBeNull();
  });
});

describe("aviso do e-mail", () => {
  it("diz se foi enviado ou se é preciso mandar o link", () => {
    expect(emailSentNotice(true, "a@b.com")).toContain("a@b.com");
    expect(emailSentNotice(false, "a@b.com")).toContain("mande o link");
  });
});

describe("validação do e-mail do convite", () => {
  it("exige e-mail válido", () => {
    expect(inviteEmailError("")).toBe("Informe o e-mail do técnico.");
    expect(inviteEmailError("abc")).toBe("E-mail inválido.");
    expect(inviteEmailError(" a@b.com ")).toBe("");
  });
});
