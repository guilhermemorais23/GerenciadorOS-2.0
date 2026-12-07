// Testes das regras puras da Fase F: orçamentos (lib/orcamentos.ts), financeiro
// (lib/financeiro.ts) e cliente rápido (customerAddress/addressAfterCustomerPick).
import { describe, expect, it } from "vitest";
import { addressAfterCustomerPick, customerAddress } from "../lib/cadastros";
import { navGroups, requiredPermission } from "../lib/navigation";
import { financePath, financeSituation, receivedShare } from "../lib/financeiro";
import {
  QUOTE_LIMITS,
  canWriteQuotes,
  describeQuoteEvent,
  quoteListPath,
  quotePayload,
  quoteTabCount,
  validateApproval,
  validateQuoteForm,
  validateRejectionReason,
  type QuoteFormValues,
} from "../lib/orcamentos";
import type { ItemDraft } from "../lib/ordens";

const service = (over: Partial<ItemDraft> = {}): ItemDraft => ({
  key: "s",
  kind: "SERVICE",
  serviceId: "srv1",
  description: "Limpeza de split",
  quantity: "1",
  price: "180,00",
  ...over,
});

const base: QuoteFormValues = { customerId: "c1", address: "", notes: "", items: [] };

describe("orçamento: formulário", () => {
  it("rascunho pode nascer sem itens; só o cliente é obrigatório", () => {
    expect(validateQuoteForm(base)).toEqual({});
    expect(validateQuoteForm({ ...base, customerId: "" }).customerId).toBeTruthy();
  });

  it("aponta cada problema dos itens com a chave da API", () => {
    const errors = validateQuoteForm({
      ...base,
      items: [
        service({ description: " ", quantity: "0", price: "" }),
        service({ quantity: "1,2345", price: "9.999.999,99" }),
      ],
    });
    expect(errors).toMatchObject({
      "items.0.description": expect.any(String),
      "items.0.quantity": expect.any(String),
      "items.0.unitPriceCents": expect.any(String),
      "items.1.quantity": expect.any(String),
    });
  });

  it("limites de endereço, observações e quantidade de itens", () => {
    const tooMany = Array.from({ length: QUOTE_LIMITS.maxItems + 1 }, (_, i) =>
      service({ key: String(i) }),
    );
    const errors = validateQuoteForm({
      ...base,
      address: "x".repeat(QUOTE_LIMITS.address + 1),
      notes: "x".repeat(QUOTE_LIMITS.notes + 1),
      items: tooMany,
    });
    expect(Object.keys(errors)).toEqual(expect.arrayContaining(["address", "notes", "items"]));
  });

  it("payload: quantidade fracionada, preço em centavos e textos aparados", () => {
    const payload = quotePayload({
      customerId: "c1",
      address: "  Rua A, 10 ",
      notes: " Garantia 90 dias ",
      items: [
        service({ quantity: "1,5", price: "150,00" }),
        {
          key: "m",
          kind: "MATERIAL",
          serviceId: null,
          description: " Gás ",
          quantity: "2",
          price: "45,5",
        },
      ],
    });
    expect(payload).toEqual({
      customerId: "c1",
      address: "Rua A, 10",
      notes: "Garantia 90 dias",
      items: [
        {
          kind: "SERVICE",
          serviceId: "srv1",
          description: "Limpeza de split",
          quantity: 1.5,
          unitPriceCents: 15000,
        },
        {
          kind: "MATERIAL",
          serviceId: null,
          description: "Gás",
          quantity: 2,
          unitPriceCents: 4550,
        },
      ],
    });
  });
});

describe("orçamento: aprovar e recusar", () => {
  it("aprovar precisa de 1 item; a data é opcional mas, se vier, tem de existir", () => {
    expect(validateApproval({ itemCount: 0, date: "" })).toMatch(/pelo menos um item/);
    expect(validateApproval({ itemCount: 1, date: "" })).toBeNull();
    expect(validateApproval({ itemCount: 1, date: "2026-12-10" })).toBeNull();
    expect(validateApproval({ itemCount: 1, date: "2026-02-30" })).toMatch(/inválida/);
  });

  it("motivo da recusa é opcional, até 500 letras", () => {
    expect(validateRejectionReason("")).toBeNull();
    expect(validateRejectionReason("x".repeat(500))).toBeNull();
    expect(validateRejectionReason("x".repeat(501))).toBeTruthy();
  });

  it("só a gestão com quotes:write cria orçamento", () => {
    expect(canWriteQuotes("OWNER", ["quotes:write"])).toBe(true);
    expect(canWriteQuotes("MANAGER", ["quotes:write"])).toBe(true);
    expect(canWriteQuotes("MANAGER", ["quotes:read"])).toBe(false);
    expect(canWriteQuotes("FINANCE", ["quotes:read", "quotes:write"])).toBe(false);
    expect(canWriteQuotes("TECHNICIAN", ["quotes:write"])).toBe(false);
    expect(canWriteQuotes(undefined, [])).toBe(false);
  });
});

describe("orçamento: lista e histórico", () => {
  it("monta a query só com o que foi usado", () => {
    const url = new URL(
      quoteListPath({ page: 2, search: "  padaria ", status: "DRAFT" }),
      "http://x",
    );
    expect(url.pathname).toBe("/api/v1/quotes");
    expect(url.searchParams.get("search")).toBe("padaria");
    expect(url.searchParams.get("status")).toBe("DRAFT");
    const plain = new URL(quoteListPath({ page: 1 }), "http://x");
    expect([...plain.searchParams.keys()].sort()).toEqual(["page", "pageSize"]);
  });

  it("contador das abas: Todos soma as três situações", () => {
    const counts = { DRAFT: 2, APPROVED: 3 };
    expect(quoteTabCount(counts, "")).toBe(5);
    expect(quoteTabCount(counts, "REJECTED")).toBe(0);
    expect(quoteTabCount(counts, "APPROVED")).toBe(3);
  });

  it("descreve o histórico em português", () => {
    expect(describeQuoteEvent({ type: "CREATED", note: null })).toEqual({
      title: "Orçamento criado",
      detail: "Rascunho",
    });
    expect(describeQuoteEvent({ type: "UPDATED", note: "Itens: 1 -> 2" }).detail).toBe(
      "Mudou: Itens: 1 -> 2",
    );
    expect(describeQuoteEvent({ type: "APPROVED", note: "OS-00007 criada" }).detail).toBe(
      "OS-00007 criada",
    );
    expect(describeQuoteEvent({ type: "REJECTED", note: null }).detail).toBe(
      "Sem motivo informado",
    );
    expect(describeQuoteEvent({ type: "REJECTED", note: " caro " }).detail).toBe("Motivo: caro");
  });
});

describe("cliente rápido", () => {
  it("endereço do cadastro junta rua e cidade sem repetir", () => {
    expect(customerAddress({ address: "Rua A, 10", city: "Recife" })).toBe("Rua A, 10 - Recife");
    expect(customerAddress({ address: "Rua A, 10 - Recife", city: "Recife" })).toBe(
      "Rua A, 10 - Recife",
    );
    expect(customerAddress({ address: null, city: "Olinda" })).toBe("Olinda");
    expect(customerAddress({ address: null, city: null })).toBe("");
  });

  it("preenche o endereço vazio ou o que a tela sugeriu; não apaga o que a pessoa digitou", () => {
    const ana = { address: "Rua A, 10", city: "Recife" };
    const bia = { address: "Av. B, 20", city: "Olinda" };
    const first = addressAfterCustomerPick("", "", ana);
    expect(first).toEqual({ address: "Rua A, 10 - Recife", suggestion: "Rua A, 10 - Recife" });
    // Trocou de cliente sem mexer no endereço: segue o novo cliente.
    expect(addressAfterCustomerPick(first.address, first.suggestion, bia).address).toBe(
      "Av. B, 20 - Olinda",
    );
    // A pessoa digitou outro endereço: fica o dela.
    expect(addressAfterCustomerPick("Galpão 3", first.suggestion, bia).address).toBe("Galpão 3");
    // Limpou o cliente: some o endereço sugerido.
    expect(addressAfterCustomerPick(first.address, first.suggestion, null).address).toBe("");
  });
});

describe("financeiro", () => {
  it("monta a query com a visão e a busca", () => {
    const url = new URL(financePath({ view: "received", page: 1, search: " ORC-3 " }), "http://x");
    expect(url.pathname).toBe("/api/v1/finance");
    expect(url.searchParams.get("view")).toBe("received");
    expect(url.searchParams.get("search")).toBe("ORC-3");
    expect(
      new URL(financePath({ view: "receivable", page: 1 }), "http://x").searchParams.has("search"),
    ).toBe(false);
  });

  it("situação da linha", () => {
    expect(financeSituation({ paymentStatus: "PAID", status: "COMPLETED" }).label).toBe("Pago");
    expect(financeSituation({ paymentStatus: null, status: "COMPLETED" }).label).toBe(
      "Concluída, a receber",
    );
    expect(financeSituation({ paymentStatus: "PENDING", status: "SCHEDULED" }).label).toBe(
      "A receber",
    );
  });

  it("porcentagem recebida do total", () => {
    const t = (rec: number, recv: number) => ({
      receivable: { count: 1, totalCents: rec },
      received: { count: 1, totalCents: recv },
    });
    expect(receivedShare(t(7500, 2500))).toBe(25);
    expect(receivedShare(t(0, 0))).toBe(0);
    expect(receivedShare(t(0, 100))).toBe(100);
  });
});

describe("menu", () => {
  it("Orçamentos fica logo acima da Agenda e exige quotes:read; Financeiro exige finance:read", () => {
    const items = navGroups.flatMap((g) => g.items);
    const labels = items.map((i) => i.label);
    expect(labels.indexOf("Orçamentos")).toBe(labels.indexOf("Agenda") - 1);
    expect(requiredPermission("/orcamentos/abc/editar")).toBe("quotes:read");
    expect(requiredPermission("/financeiro")).toBe("finance:read");
  });
});
