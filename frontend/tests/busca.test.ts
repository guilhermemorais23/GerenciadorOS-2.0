// Testes das regras puras da busca global (lib/busca.ts).
import { describe, expect, it } from "vitest";
import {
  countItems,
  isSearchShortcut,
  itemAt,
  moveSelection,
  searchPath,
  visibleGroups,
  type SearchItem,
  type SearchResponse,
} from "../lib/busca";

const item = (id: string, type: SearchItem["type"] = "customer"): SearchItem => ({
  type,
  id,
  code: null,
  label: `Item ${id}`,
  detail: "",
  href: `/x/${id}`,
});

describe("searchPath", () => {
  it("não busca com menos de 2 letras (espaços não contam)", () => {
    expect(searchPath("")).toBeNull();
    expect(searchPath("a")).toBeNull();
    expect(searchPath("  a ")).toBeNull();
  });
  it("codifica o termo e corta em 100 caracteres", () => {
    expect(searchPath(" João & Cia ")).toBe("/api/v1/search?q=Jo%C3%A3o%20%26%20Cia");
    expect(searchPath("x".repeat(150))).toBe(`/api/v1/search?q=${"x".repeat(100)}`);
  });
});

describe("busca do dono da plataforma", () => {
  it("usa a rota da plataforma, com o mesmo mínimo de letras", () => {
    expect(searchPath(" Alfa ", "platform")).toBe("/api/v1/platform/search?q=Alfa");
    expect(searchPath("a", "platform")).toBeNull();
  });
  it("dá título aos grupos de empresas e erros", () => {
    const groups = visibleGroups({
      groups: [
        { key: "companies", items: [item("e1", "company")] },
        { key: "errors", items: [item("x1", "systemError")] },
      ],
    });
    expect(groups.map((g) => g.label)).toEqual(["Empresas", "Erros do sistema"]);
  });
});

describe("visibleGroups", () => {
  const response: SearchResponse = {
    groups: [
      { key: "workOrders", items: [item("o1", "workOrder")] },
      { key: "quotes", items: [] },
      { key: "customers", items: [item("c1"), item("c2")] },
    ],
  };

  it("esconde grupo vazio, dá título e numera em sequência entre os grupos", () => {
    const groups = visibleGroups(response);
    expect(groups.map((g) => g.label)).toEqual(["Ordens de serviço", "Clientes"]);
    expect(groups.flatMap((g) => g.items.map((i) => [i.id, i.index]))).toEqual([
      ["o1", 0],
      ["c1", 1],
      ["c2", 2],
    ]);
    expect(countItems(groups)).toBe(3);
    expect(itemAt(groups, 2)?.id).toBe("c2");
    expect(itemAt(groups, 3)).toBeUndefined();
  });

  it("sem resposta = nada", () => {
    expect(visibleGroups(undefined)).toEqual([]);
  });

  it("dá título aos grupos da Fase G (equipamentos, contratos e chamados)", () => {
    const groups = visibleGroups({
      groups: [
        { key: "services", items: [item("s1", "service")] },
        { key: "equipment", items: [item("e1", "equipment")] },
        { key: "contracts", items: [item("k1", "contract")] },
        { key: "tickets", items: [item("t1", "ticket")] },
      ],
    });
    expect(groups.map((g) => g.label)).toEqual([
      "Serviços",
      "Equipamentos",
      "Contratos",
      "Chamados",
    ]);
    expect(groups.flatMap((g) => g.items.map((i) => i.index))).toEqual([0, 1, 2, 3]);
  });
});

describe("moveSelection", () => {
  it("anda, dá a volta e começa do lado certo", () => {
    expect(moveSelection(-1, 1, 3)).toBe(0);
    expect(moveSelection(-1, -1, 3)).toBe(2);
    expect(moveSelection(0, 1, 3)).toBe(1);
    expect(moveSelection(2, 1, 3)).toBe(0);
    expect(moveSelection(0, -1, 3)).toBe(2);
    expect(moveSelection(0, 1, 0)).toBe(-1);
  });
});

describe("isSearchShortcut", () => {
  const base = { key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  it("Ctrl+K e Cmd+K (maiúscula também)", () => {
    expect(isSearchShortcut({ ...base, ctrlKey: true })).toBe(true);
    expect(isSearchShortcut({ ...base, metaKey: true })).toBe(true);
    expect(isSearchShortcut({ ...base, key: "K", ctrlKey: true })).toBe(true);
  });
  it("K sozinho, com Alt/Shift ou outra tecla não é atalho", () => {
    expect(isSearchShortcut(base)).toBe(false);
    expect(isSearchShortcut({ ...base, ctrlKey: true, altKey: true })).toBe(false);
    expect(isSearchShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isSearchShortcut({ ...base, key: "j", ctrlKey: true })).toBe(false);
  });
});
