// Testes das regras dos equipamentos (lib/equipamentos.ts): caminhos da API, formatação,
// validação do cadastro e o seletor usado na OS, no orçamento e no contrato.
import { describe, expect, it } from "vitest";
import {
  EQUIPMENT_LIMITS,
  brandModel,
  customerEquipmentPath,
  equipmentApi,
  equipmentDetails,
  equipmentFormValues,
  equipmentIdsChanged,
  equipmentIdsError,
  equipmentIdsPayload,
  equipmentOptions,
  formatLastMaintenance,
  formatPlainDay,
  newEquipmentHref,
  selectionAfterCustomerChange,
  toggleEquipment,
  validateEquipment,
  warrantyState,
  type EquipmentFormValues,
  type EquipmentRef,
} from "../lib/equipamentos";

const ref = (id: string, extra: Partial<EquipmentRef> = {}): EquipmentRef => ({
  id,
  code: `EQ-${id}`,
  number: 1,
  name: `Equipamento ${id}`,
  brand: null,
  model: null,
  serialNumber: null,
  location: null,
  status: "OPERATIONAL",
  archivedAt: null,
  ...extra,
});

const form = (extra: Partial<EquipmentFormValues> = {}): EquipmentFormValues => ({
  ...equipmentFormValues(undefined, "c1"),
  name: "Split Hi Wall 12.000 BTUs",
  ...extra,
});

describe("caminhos da API", () => {
  it("lista com filtros de cliente e situação só quando preenchidos", () => {
    expect(equipmentApi.listPath({ page: 1 })).toBe(
      "/api/v1/equipment?page=1&pageSize=20&status=active",
    );
    expect(
      equipmentApi.listPath({
        page: 2,
        search: " lg ",
        status: "archived",
        customerId: "c1",
        situation: "MAINTENANCE",
      }),
    ).toBe(
      "/api/v1/equipment?page=2&pageSize=20&status=archived&search=lg&customerId=c1&situation=MAINTENANCE",
    );
    expect(equipmentApi.listPath({ page: 1, situation: "" })).not.toContain("situation");
  });
  it("seletor busca os 100 ativos do cliente", () => {
    expect(customerEquipmentPath("c 1")).toBe(
      "/api/v1/equipment?page=1&pageSize=100&status=active&customerId=c+1",
    );
  });
  it("link de cadastro leva o cliente na URL", () => {
    expect(newEquipmentHref("a/b")).toBe("/equipamentos/novo?customerId=a%2Fb");
    expect(newEquipmentHref()).toBe("/equipamentos/novo");
    expect(equipmentApi.itemPath("x/y")).toBe("/api/v1/equipment/x%2Fy");
  });
});

describe("formatação", () => {
  it("marca, modelo, série e local", () => {
    const item = ref("1", { brand: "LG", model: " Dual ", serialNumber: "ABC", location: "Sala" });
    expect(brandModel(item)).toBe("LG · Dual");
    expect(equipmentDetails(item)).toBe("LG · Dual · Série ABC · Sala");
    expect(equipmentDetails(item, { location: false })).toBe("LG · Dual · Série ABC");
    expect(equipmentDetails(ref("2"))).toBe("");
  });
  it("data sem hora não muda de dia (sem fuso)", () => {
    expect(formatPlainDay("2026-01-01")).toBe("01/01/2026");
    expect(formatPlainDay(null)).toBe("—");
  });
  it("última manutenção: dia local, ou Nunca", () => {
    expect(formatLastMaintenance(null)).toBe("Nunca");
    expect(formatLastMaintenance("lixo")).toBe("Nunca");
    const local = new Date(2026, 11, 5, 15, 0);
    expect(formatLastMaintenance(local.toISOString())).toBe("05/12/2026");
  });
  it("garantia em dia, vencida ou sem data", () => {
    expect(warrantyState(null, "2026-12-07")).toBe("none");
    expect(warrantyState("2026-12-07", "2026-12-07")).toBe("active");
    expect(warrantyState("2026-12-06", "2026-12-07")).toBe("expired");
  });
});

describe("validateEquipment", () => {
  it("aceita o mínimo e converte vazios (datas vazias viram null)", () => {
    const result = validateEquipment(form({ brand: "  LG ", notes: " " }));
    expect(result).toEqual({
      ok: true,
      input: {
        customerId: "c1",
        name: "Split Hi Wall 12.000 BTUs",
        brand: "LG",
        model: "",
        serialNumber: "",
        location: "",
        installedOn: null,
        warrantyUntil: null,
        status: "OPERATIONAL",
        notes: "",
      },
    });
  });
  it("cliente e nome obrigatórios; nome de 2 a 120", () => {
    const empty = validateEquipment(form({ customerId: "", name: " " }));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(Object.keys(empty.errors).sort()).toEqual(["customerId", "name"]);
    const short = validateEquipment(form({ name: "A" }));
    expect(!short.ok && short.errors.name).toBe("Use de 2 a 120 caracteres.");
    const long = validateEquipment(form({ name: "x".repeat(121) }));
    expect(long.ok).toBe(false);
  });
  it("limites dos textos", () => {
    const result = validateEquipment(
      form({
        brand: "b".repeat(EQUIPMENT_LIMITS.brand + 1),
        model: "m".repeat(EQUIPMENT_LIMITS.model + 1),
        serialNumber: "s".repeat(EQUIPMENT_LIMITS.serialNumber + 1),
        location: "l".repeat(EQUIPMENT_LIMITS.location + 1),
        notes: "n".repeat(EQUIPMENT_LIMITS.notes + 1),
      }),
    );
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual([
      "brand",
      "location",
      "model",
      "notes",
      "serialNumber",
    ]);
  });
  it("garantia não pode terminar antes da instalação; mesmo dia vale", () => {
    const bad = validateEquipment(form({ installedOn: "2026-05-10", warrantyUntil: "2026-05-09" }));
    expect(!bad.ok && bad.errors.warrantyUntil).toBe(
      "A garantia não pode terminar antes da instalação.",
    );
    const same = validateEquipment(
      form({ installedOn: "2026-05-10", warrantyUntil: "2026-05-10" }),
    );
    expect(same.ok).toBe(true);
    const onlyWarranty = validateEquipment(form({ warrantyUntil: "2027-01-01" }));
    expect(onlyWarranty.ok && onlyWarranty.input.warrantyUntil).toBe("2027-01-01");
  });
  it("data inválida", () => {
    const bad = validateEquipment(form({ installedOn: "2026-02-30" }));
    expect(!bad.ok && bad.errors.installedOn).toBe("Data inválida.");
  });
});

describe("seletor de equipamentos", () => {
  it("marca e desmarca", () => {
    expect(toggleEquipment([], "a")).toEqual({ selected: ["a"], error: null });
    expect(toggleEquipment(["a", "b"], "a")).toEqual({ selected: ["b"], error: null });
  });
  it("não passa de 20, mas sempre deixa desmarcar", () => {
    const full = Array.from({ length: 20 }, (_, i) => `e${i}`);
    const tried = toggleEquipment(full, "novo");
    expect(tried.selected).toHaveLength(20);
    expect(tried.error).toBe("Marque no máximo 20 equipamentos.");
    expect(toggleEquipment(full, "e3").selected).toHaveLength(19);
  });
  it("trocar de cliente limpa a seleção; o mesmo cliente mantém", () => {
    expect(selectionAfterCustomerChange("c1", "c2", ["a"])).toEqual([]);
    expect(selectionAfterCustomerChange("c1", "", ["a"])).toEqual([]);
    expect(selectionAfterCustomerChange("c1", "c1", ["a"])).toEqual(["a"]);
  });
  it("opções: ativos + ligados (arquivados) sem repetir, só com o mesmo cliente", () => {
    const active = [ref("a"), ref("b")];
    const linked = [ref("b"), ref("z", { archivedAt: "2026-01-01T00:00:00Z" })];
    expect(equipmentOptions(active, linked, true).map((e) => e.id)).toEqual(["a", "b", "z"]);
    expect(equipmentOptions(active, linked, false).map((e) => e.id)).toEqual(["a", "b"]);
  });
  it("detecta mudança sem ligar para a ordem", () => {
    expect(equipmentIdsChanged(["a", "b"], ["b", "a"])).toBe(false);
    expect(equipmentIdsChanged(["a"], ["a", "b"])).toBe(true);
    expect(equipmentIdsChanged(["a", "b"], ["a", "c"])).toBe(true);
  });
  it("o que vai no corpo da requisição", () => {
    // Criação: só se marcou algo.
    expect(
      equipmentIdsPayload({ editing: false, saved: [], current: [], customerChanged: false }),
    ).toBeUndefined();
    expect(
      equipmentIdsPayload({ editing: false, saved: [], current: ["a"], customerChanged: false }),
    ).toEqual(["a"]);
    // Edição sem mudança: não manda (não mexe nos equipamentos).
    expect(
      equipmentIdsPayload({ editing: true, saved: ["a"], current: ["a"], customerChanged: false }),
    ).toBeUndefined();
    // Edição: desmarcar tudo manda lista vazia (substitui).
    expect(
      equipmentIdsPayload({ editing: true, saved: ["a"], current: [], customerChanged: false }),
    ).toEqual([]);
    // Trocou o cliente: manda sempre a lista (mesmo vazia).
    expect(
      equipmentIdsPayload({ editing: true, saved: [], current: [], customerChanged: true }),
    ).toEqual([]);
  });
  it("acha o erro do servidor em equipmentIds ou equipmentIds.N", () => {
    expect(equipmentIdsError({ equipmentIds: "Inválido" })).toBe("Inválido");
    expect(equipmentIdsError({ title: "x", "equipmentIds.2": "Outro cliente" })).toBe(
      "Outro cliente",
    );
    expect(equipmentIdsError({ title: "x" })).toBeUndefined();
  });
});
