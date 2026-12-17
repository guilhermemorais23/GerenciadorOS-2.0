import { describe, expect, it } from "vitest";
import { linkWhatsApp, montarMensagemTeste } from "../lib/contato";

describe("pedido de teste pelo WhatsApp", () => {
  const pedido = { nome: " Ana ", empresa: "Frio Max", plano: "Equipe" as const, tecnicos: "3" };

  it("monta a mensagem com nome, empresa, plano e técnicos", () => {
    const msg = montarMensagemTeste(pedido);
    expect(msg).toContain("Meu nome: Ana\n");
    expect(msg).toContain("Empresa: Frio Max");
    expect(msg).toContain("Plano de interesse: Equipe");
    expect(msg).toContain("Técnicos em campo: 3");
  });

  it("omite a linha de técnicos quando vazia", () => {
    expect(montarMensagemTeste({ ...pedido, tecnicos: " " })).not.toContain("Técnicos");
  });

  it("gera o link wa.me só com dígitos e o texto codificado", () => {
    expect(linkWhatsApp("Olá & oi", "+55 (85) 99999-8888")).toBe(
      "https://wa.me/5585999998888?text=Ol%C3%A1%20%26%20oi",
    );
  });

  it("retorna null sem número configurado", () => {
    expect(linkWhatsApp("oi", "")).toBeNull();
  });
});
