// Testes das regras puras do PDF da OS (lib/relatorio.ts): relatório de conclusão, envio,
// fotos, assinatura, Configurações › Relatório PDF e a verificação pública.
import { describe, expect, it } from "vitest";
import {
  ALL_REPORT_OPTIONS,
  REPORT_OPTIONS,
  bufferToHex,
  completionPayload,
  completionValuesFrom,
  currentReport,
  filenameFromDisposition,
  firstName,
  fitWithin,
  formatDateTimeLong,
  formatFileSize,
  formatOrderWarranty,
  formatPageCount,
  formatVerifyCode,
  formatWarranty,
  groupHash,
  maskCpfOrCnpj,
  normalizeHexColor,
  normalizeVerifyCode,
  parseVerifyCodeParam,
  parseWarrantyDays,
  photoCaptionHeaders,
  photoErrorMessage,
  photoUploadPath,
  previousReports,
  reportFileInfo,
  reportFileName,
  reportPaths,
  reportSettingsPayload,
  sameSha256,
  samplePath,
  sendErrorMessage,
  settingsDraftFrom,
  suggestedSendMessage,
  uploadContentType,
  validateCompletion,
  validateReportSettings,
  validateSendForm,
  validateSignerName,
  verifyPath,
  warrantyTermsPreview,
  type CompletionValues,
  type ReportSettings,
  type ReportSettingsDraft,
} from "../lib/relatorio";

describe("arquivo do PDF", () => {
  it("formata o tamanho com vírgula", () => {
    expect(formatFileSize(500)).toBe("500 B");
    expect(formatFileSize(1024)).toBe("1 KB");
    expect(formatFileSize(840_000)).toBe("820 KB");
    expect(formatFileSize(1.4 * 1024 * 1024)).toBe("1,4 MB");
    expect(formatFileSize(null)).toBe("");
    expect(formatFileSize(-1)).toBe("");
  });

  it("formata o número de páginas", () => {
    expect(formatPageCount(1)).toBe("1 página");
    expect(formatPageCount(2)).toBe("2 páginas");
    expect(formatPageCount(null)).toBe("");
    expect(formatPageCount(0)).toBe("");
  });

  it("junta páginas e tamanho, pulando o que falta", () => {
    expect(reportFileInfo({ pageCount: 2, sizeBytes: 1.4 * 1024 * 1024 })).toBe(
      "2 páginas · 1,4 MB",
    );
    expect(reportFileInfo({ pageCount: null, sizeBytes: 2048 })).toBe("2 KB");
    expect(reportFileInfo({ pageCount: null, sizeBytes: null })).toBe("");
  });

  it("monta o nome do arquivo igual ao servidor", () => {
    expect(reportFileName("OS-00042", 1)).toBe("Relatorio-OS-00042.pdf");
    expect(reportFileName("OS-00042", 2)).toBe("Relatorio-OS-00042-v2.pdf");
  });

  it("lê o nome do Content-Disposition, com reserva", () => {
    expect(filenameFromDisposition('attachment; filename="Relatorio-OS-00001.pdf"', "x.pdf")).toBe(
      "Relatorio-OS-00001.pdf",
    );
    expect(filenameFromDisposition("inline; filename=Exemplo.pdf", "x.pdf")).toBe("Exemplo.pdf");
    expect(
      filenameFromDisposition("attachment; filename*=UTF-8''Relat%C3%B3rio.pdf", "x.pdf"),
    ).toBe("Relatório.pdf");
    expect(filenameFromDisposition(null, "Relatorio-OS-00001.pdf")).toBe("Relatorio-OS-00001.pdf");
    expect(filenameFromDisposition('attachment; filename="../../etc/x.pdf"', "f.pdf")).toBe(
      "....etcx.pdf",
    );
    expect(filenameFromDisposition('attachment; filename=""', "f.pdf")).toBe("f.pdf");
  });

  it("separa a versão atual das anteriores (as que falharam não entram)", () => {
    const reports = [
      { id: "c", current: false, status: "FAILED" as const },
      { id: "b", current: true, status: "READY" as const },
      { id: "a", current: false, status: "READY" as const },
    ];
    expect(currentReport(reports)?.id).toBe("b");
    expect(previousReports(reports).map((r) => r.id)).toEqual(["a"]);
    expect(currentReport([])).toBeNull();
  });
});

describe("caminhos da API", () => {
  it("monta o upload de foto só com a fase (a legenda não vai na query)", () => {
    expect(photoUploadPath("o1", "BEFORE")).toBe("/api/v1/work-orders/o1/photos?phase=BEFORE");
    expect(photoUploadPath("o 1", "AFTER")).toBe("/api/v1/work-orders/o%201/photos?phase=AFTER");
  });

  it("manda a legenda codificada no cabeçalho x-photo-caption", () => {
    expect(photoCaptionHeaders("  ")).toEqual({});
    expect(photoCaptionHeaders(" Peça trocada ")).toEqual({
      "x-photo-caption": "Pe%C3%A7a%20trocada",
    });
    expect(
      decodeURIComponent(photoCaptionHeaders("ç".repeat(200))["x-photo-caption"]!),
    ).toHaveLength(120);
  });

  it("monta o PDF com e sem download", () => {
    expect(reportPaths.pdf("o 1", "r1")).toBe("/api/v1/work-orders/o%201/reports/r1/pdf");
    expect(reportPaths.pdf("o1", "r1", true)).toBe(
      "/api/v1/work-orders/o1/reports/r1/pdf?download=1",
    );
  });

  it("manda a cor do exemplo só quando é válida", () => {
    expect(samplePath("BAND", "#0F7A55")).toBe(
      "/api/v1/settings/report/sample?template=BAND&color=%230f7a55",
    );
    expect(samplePath("CLASSIC", "azul")).toBe("/api/v1/settings/report/sample?template=CLASSIC");
  });

  it("manda os interruptores do exemplo com os nomes da API", () => {
    const query = new URLSearchParams(
      samplePath("CLASSIC", "#1264ed", {
        ...ALL_REPORT_OPTIONS,
        showPrices: false,
        showPhotos: false,
      }).split("?")[1],
    );
    expect(query.get("showPrices")).toBe("false");
    expect(query.get("showPhotos")).toBe("false");
    expect(query.get("showPayment")).toBe("true");
    expect(query.get("showTimes")).toBe("true");
    expect(query.get("showEquipment")).toBe("true");
    // Os 8 interruptores vão (o que não for mandado usaria o salvo).
    expect(REPORT_OPTIONS).toHaveLength(8);
    expect(REPORT_OPTIONS.every(({ key }) => query.has(key))).toBe(true);
  });

  it("escapa o código da verificação pública", () => {
    expect(verifyPath(" 7F3K-92QA-XM4P ")).toBe("/api/v1/public/reports/7F3K-92QA-XM4P");
    expect(verifyPath("a/b")).toBe("/api/v1/public/reports/a%2Fb");
  });
});

describe("envio ao cliente", () => {
  it("pega o primeiro nome", () => {
    expect(firstName("  Mariana Souza Lima ")).toBe("Mariana");
    expect(firstName(null)).toBe("");
  });

  it("sugere a mensagem com o nome do cliente e a empresa", () => {
    expect(suggestedSendMessage("Mariana Souza", "Climatiza Bem")).toBe(
      "Olá, Mariana! Segue o relatório do atendimento. Qualquer dúvida, estamos à disposição. — Climatiza Bem",
    );
    expect(suggestedSendMessage("", null)).toBe(
      "Olá! Segue o relatório do atendimento. Qualquer dúvida, estamos à disposição.",
    );
  });

  it("valida o e-mail e o tamanho da mensagem", () => {
    expect(validateSendForm({ to: "", message: "" })).toEqual({
      to: "Informe o e-mail do cliente.",
    });
    expect(validateSendForm({ to: "sem-arroba", message: "" }).to).toBe("E-mail inválido.");
    expect(validateSendForm({ to: " a@b.com ", message: "x".repeat(1000) })).toEqual({});
    expect(validateSendForm({ to: "a@b.com", message: "x".repeat(1001) }).message).toMatch(/1000/);
  });

  it("explica os erros do envio", () => {
    expect(sendErrorMessage({ status: 429, code: "SEND_LIMIT" })).toMatch(/Limite de envios/);
    expect(sendErrorMessage({ status: 422, code: "CHANNEL_UNAVAILABLE" })).toMatch(/em breve/);
    expect(sendErrorMessage({ status: 409, code: "REPORT_NOT_READY" })).toMatch(/não está pronto/);
    expect(sendErrorMessage({ status: 409, code: "WORK_ORDER_NOT_COMPLETED" })).toMatch(
      /Só OS concluída/,
    );
    expect(sendErrorMessage({ status: 403, code: "FORBIDDEN" })).toMatch(/baixar o PDF/);
    expect(sendErrorMessage({ status: 400, code: "X", message: "Outro erro." })).toBe(
      "Outro erro.",
    );
  });
});

describe("relatório de conclusão", () => {
  const empty: CompletionValues = {
    workPerformed: "",
    technicianNotes: "",
    paymentMethod: "",
    paymentStatus: "",
    warrantyEnabled: false,
    warrantyDays: "",
  };
  const source = {
    workPerformed: "Limpeza",
    technicianNotes: null,
    paymentMethod: "PIX" as const,
    paymentStatus: null,
    warrantyEnabled: true,
    warrantyDays: 90,
  };

  it("converte os dados da OS para o formulário", () => {
    expect(completionValuesFrom(source)).toEqual({
      ...empty,
      workPerformed: "Limpeza",
      paymentMethod: "PIX",
      warrantyEnabled: true,
      warrantyDays: "90",
    });
    // Garantia desligada: os dias começam vazios (mesmo se a OS tiver um valor antigo).
    expect(completionValuesFrom({ ...source, warrantyEnabled: false })).toMatchObject({
      warrantyEnabled: false,
      warrantyDays: "",
    });
  });

  it("escreve a garantia da OS para leitura", () => {
    expect(formatOrderWarranty({ warrantyEnabled: true, warrantyDays: 90 })).toBe("90 dias");
    expect(formatOrderWarranty({ warrantyEnabled: true, warrantyDays: 1 })).toBe("1 dia");
    expect(formatOrderWarranty({ warrantyEnabled: false, warrantyDays: null })).toBe(
      "Sem garantia",
    );
    expect(formatOrderWarranty({ warrantyEnabled: false, warrantyDays: 30 })).toBe("Sem garantia");
  });

  it("corta o texto padrão da garantia num trecho", () => {
    expect(warrantyTermsPreview(null)).toBe("");
    expect(warrantyTermsPreview("  Cobre   o serviço.  ")).toBe("Cobre o serviço.");
    const long = warrantyTermsPreview("a".repeat(300), 20);
    expect(long).toHaveLength(20);
    expect(long.endsWith("…")).toBe(true);
  });

  it("lê a garantia em dias", () => {
    expect(parseWarrantyDays("")).toEqual({ ok: true, days: null });
    expect(parseWarrantyDays(" 90 ")).toEqual({ ok: true, days: 90 });
    expect(parseWarrantyDays("0")).toEqual({ ok: true, days: 0 });
    expect(parseWarrantyDays("3650")).toEqual({ ok: true, days: 3650 });
    expect(parseWarrantyDays("3651").ok).toBe(false);
    expect(parseWarrantyDays("1,5").ok).toBe(false);
    expect(parseWarrantyDays("-1").ok).toBe(false);
  });

  it("escreve a garantia por extenso", () => {
    expect(formatWarranty(null)).toBe("Não informada");
    expect(formatWarranty(0)).toBe("Sem garantia");
    expect(formatWarranty(1)).toBe("1 dia");
    expect(formatWarranty(90)).toBe("90 dias");
  });

  it("valida tamanho dos textos e a garantia", () => {
    expect(validateCompletion(empty)).toEqual({});
    const errors = validateCompletion({
      ...empty,
      workPerformed: "x".repeat(2001),
      technicianNotes: "y".repeat(2001),
      warrantyEnabled: true,
      warrantyDays: "99999",
    });
    expect(Object.keys(errors).sort()).toEqual([
      "technicianNotes",
      "warrantyDays",
      "workPerformed",
    ]);
  });

  it("garantia ligada exige os dias (1 a 3650); desligada ignora os dias", () => {
    const on = { ...empty, warrantyEnabled: true };
    expect(validateCompletion({ ...on, warrantyDays: "" }).warrantyDays).toMatch(/1 a 3650/);
    expect(validateCompletion({ ...on, warrantyDays: "0" }).warrantyDays).toMatch(/1 a 3650/);
    expect(validateCompletion({ ...on, warrantyDays: "3651" }).warrantyDays).toMatch(/10 anos/);
    expect(validateCompletion({ ...on, warrantyDays: "90" })).toEqual({});
    expect(validateCompletion({ ...empty, warrantyDays: "abc" })).toEqual({});
  });

  it("manda só o que mudou; texto apagado vira null", () => {
    const initial = {
      ...empty,
      workPerformed: "Limpeza",
      warrantyEnabled: true,
      warrantyDays: "90",
    };
    expect(completionPayload(initial, initial, { canManage: true })).toEqual({});
    expect(
      completionPayload(
        { ...initial, workPerformed: "  ", technicianNotes: " Trocar filtro " },
        initial,
        { canManage: true },
      ),
    ).toEqual({ workPerformed: null, technicianNotes: "Trocar filtro" });
    // Só espaços a mais não contam como mudança.
    expect(
      completionPayload({ ...initial, workPerformed: " Limpeza " }, initial, { canManage: true }),
    ).toEqual({});
  });

  it("gestão manda pagamento e garantia", () => {
    const manage = { canManage: true };
    // Liga a garantia: vai ligada + dias.
    expect(
      completionPayload(
        {
          ...empty,
          paymentMethod: "PIX",
          paymentStatus: "PAID",
          warrantyEnabled: true,
          warrantyDays: "30",
        },
        empty,
        manage,
      ),
    ).toEqual({
      paymentMethod: "PIX",
      paymentStatus: "PAID",
      warrantyEnabled: true,
      warrantyDays: 30,
    });
    const withWarranty = { ...empty, warrantyEnabled: true, warrantyDays: "30" };
    // Desliga: vai só desligada, sem dias (dias junto dariam 400 no servidor).
    expect(
      completionPayload({ ...withWarranty, warrantyEnabled: false }, withWarranty, manage),
    ).toEqual({ warrantyEnabled: false });
    // Só muda os dias: vai ligada + dias novos.
    expect(
      completionPayload({ ...withWarranty, warrantyDays: "90" }, withWarranty, manage),
    ).toEqual({ warrantyEnabled: true, warrantyDays: 90 });
    // Dias digitados com a garantia desligada não contam como mudança.
    expect(completionPayload({ ...empty, warrantyDays: "45" }, empty, manage)).toEqual({});
    expect(completionPayload(empty, { ...empty, paymentMethod: "CASH" }, manage)).toEqual({
      paymentMethod: null,
    });
  });

  it("técnico nunca manda pagamento nem garantia (o servidor recusaria)", () => {
    expect(
      completionPayload(
        {
          ...empty,
          workPerformed: "Feito",
          paymentMethod: "PIX",
          warrantyEnabled: true,
          warrantyDays: "30",
        },
        empty,
        { canManage: false },
      ),
    ).toEqual({ workPerformed: "Feito" });
  });
});

describe("fotos e assinatura", () => {
  it("reduz a foto mantendo a proporção, sem aumentar", () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(0, 600, 1600)).toEqual({ width: 0, height: 0 });
  });

  it("escolhe o Content-Type do upload", () => {
    expect(uploadContentType("image/JPEG")).toBe("image/jpeg");
    expect(uploadContentType("image/webp")).toBe("image/webp");
    expect(uploadContentType("image/heic")).toBe("application/octet-stream");
    expect(uploadContentType("")).toBe("application/octet-stream");
  });

  it("explica os erros de foto", () => {
    expect(photoErrorMessage({ status: 415, code: "UNSUPPORTED_IMAGE" })).toMatch(/JPG/);
    expect(photoErrorMessage({ status: 413, code: "FILE_TOO_LARGE" })).toMatch(/8 MB/);
    expect(photoErrorMessage({ status: 409, code: "WORK_ORDER_LOCKED" })).toMatch(/concluída/);
    expect(photoErrorMessage({ status: 409, code: "PHOTO_LIMIT", message: "Limite de 4." })).toBe(
      "Limite de 4.",
    );
  });

  it("valida o nome de quem assina", () => {
    expect(validateSignerName(" A ")).toMatch(/Informe/);
    expect(validateSignerName("Ana")).toBeNull();
    expect(validateSignerName("x".repeat(121))).toMatch(/120/);
  });
});

describe("Configurações › Relatório PDF", () => {
  const settings: ReportSettings = {
    name: "Climatiza Bem",
    document: "11222333000181",
    phone: "83999998888",
    email: "contato@climatiza.com",
    address: null,
    brandColor: "#1264ED",
    template: "CLASSIC",
    warrantyTerms: null,
    hasLogo: false,
    templates: ["CLASSIC", "BAND", "MINIMAL", "COMPACT", "FORM"],
    ...ALL_REPORT_OPTIONS,
    showPayment: false,
  };

  it("normaliza a cor", () => {
    expect(normalizeHexColor("#1264ED")).toBe("#1264ed");
    expect(normalizeHexColor("0f7a55")).toBe("#0f7a55");
    expect(normalizeHexColor("#fff")).toBeNull();
    expect(normalizeHexColor("azul")).toBeNull();
    expect(normalizeHexColor(null)).toBeNull();
  });

  it("aplica máscara de CPF ou CNPJ conforme o tamanho", () => {
    expect(maskCpfOrCnpj("12345678909")).toBe("123.456.789-09");
    expect(maskCpfOrCnpj("11222333000181")).toBe("11.222.333/0001-81");
    expect(maskCpfOrCnpj("112223330001819999")).toBe("11.222.333/0001-81");
  });

  it("converte o salvo para o formulário com máscaras", () => {
    expect(settingsDraftFrom(settings)).toEqual({
      template: "CLASSIC",
      brandColor: "#1264ed",
      document: "11.222.333/0001-81",
      phone: "(83) 99999-8888",
      email: "contato@climatiza.com",
      address: "",
      warrantyTerms: "",
      options: { ...ALL_REPORT_OPTIONS, showPayment: false },
    });
  });

  it("valida documento, telefone, e-mail e tamanhos", () => {
    const draft = settingsDraftFrom(settings);
    expect(validateReportSettings(draft)).toEqual({});
    const bad: ReportSettingsDraft = {
      ...draft,
      brandColor: "azul",
      document: "11.222.333/0001-00",
      phone: "8399",
      email: "x@",
      address: "a".repeat(201),
      warrantyTerms: "b".repeat(301),
    };
    expect(Object.keys(validateReportSettings(bad)).sort()).toEqual([
      "address",
      "brandColor",
      "document",
      "email",
      "phone",
      "warrantyTerms",
    ]);
    // Campos vazios são permitidos (apagam o dado).
    expect(validateReportSettings({ ...draft, document: "", phone: "", email: "" })).toEqual({});
    // CPF válido também serve (empresa individual).
    expect(validateReportSettings({ ...draft, document: "123.456.789-09" })).toEqual({});
  });

  it("manda só o que mudou, com números puros e null para apagar", () => {
    const saved = settingsDraftFrom(settings);
    expect(reportSettingsPayload(saved, saved)).toEqual({});
    expect(
      reportSettingsPayload(
        {
          ...saved,
          template: "BAND",
          brandColor: "#0F7A55",
          phone: "(83) 3333-4444",
          document: "",
          email: " NOVO@Climatiza.com ",
          address: " Rua A, 10 ",
          warrantyTerms: "  ",
        },
        saved,
      ),
    ).toEqual({
      template: "BAND",
      brandColor: "#0f7a55",
      phone: "8333334444",
      document: null,
      email: "novo@climatiza.com",
      address: "Rua A, 10",
    });
  });

  it("manda só os interruptores que mudaram", () => {
    const saved = settingsDraftFrom(settings);
    expect(
      reportSettingsPayload(
        { ...saved, options: { ...saved.options, showPayment: true, showPhotos: false } },
        saved,
      ),
    ).toEqual({ showPayment: true, showPhotos: false });
  });

  it("equipamentos atendidos: ligado por padrão e vai no PATCH quando muda", () => {
    // Servidor antigo (sem showEquipment na resposta): conta como ligado.
    const { showEquipment: _omit, ...old } = settings;
    void _omit;
    const saved = settingsDraftFrom(old as typeof settings);
    expect(saved.options.showEquipment).toBe(true);
    expect(
      reportSettingsPayload(
        { ...saved, options: { ...saved.options, showEquipment: false } },
        saved,
      ),
    ).toEqual({ showEquipment: false });
    expect(REPORT_OPTIONS.find((o) => o.key === "showEquipment")?.label).toBe(
      "Equipamentos atendidos",
    );
  });

  it("tem um texto curto para cada interruptor", () => {
    expect(REPORT_OPTIONS.map((o) => o.key).sort()).toEqual(Object.keys(ALL_REPORT_OPTIONS).sort());
    expect(REPORT_OPTIONS.every((o) => o.label && o.hint.startsWith("Desligado"))).toBe(true);
  });
});

describe("verificação pública", () => {
  it("converte bytes para hexadecimal", () => {
    expect(bufferToHex(new Uint8Array([0, 15, 16, 255]))).toBe("000f10ff");
    expect(bufferToHex(new Uint8Array([1, 2]).buffer)).toBe("0102");
  });

  it("compara hashes SHA-256 ignorando maiúsculas e espaços", () => {
    const hash = "a".repeat(64);
    expect(sameSha256(hash, "A".repeat(32) + " " + "a".repeat(32))).toBe(true);
    expect(sameSha256(hash, "b".repeat(64))).toBe(false);
    expect(sameSha256("", "")).toBe(false);
    expect(sameSha256("abc", "abc")).toBe(false);
  });

  it("quebra o hash em blocos de 8", () => {
    expect(groupHash("0123456789abcdef01")).toBe("01234567 89abcdef 01");
  });

  it("formata data e hora por extenso", () => {
    expect(formatDateTimeLong(new Date(2026, 11, 6, 14, 5))).toBe("06/12/2026 às 14:05");
    expect(formatDateTimeLong(null)).toBe("—");
    expect(formatDateTimeLong("nada")).toBe("—");
  });
});

describe("código de verificação da página pública", () => {
  it("normaliza igual ao servidor: maiúsculas, sem hífens e sem espaços", () => {
    expect(normalizeVerifyCode("7f3k-92qa-xm4p")).toBe("7F3K92QAXM4P");
    expect(normalizeVerifyCode(" 7F3K 92QA XM4P ")).toBe("7F3K92QAXM4P");
    expect(normalizeVerifyCode("7F3K92QAXM4P")).toBe("7F3K92QAXM4P");
  });

  it("recusa tamanho errado", () => {
    expect(normalizeVerifyCode("")).toBeNull();
    expect(normalizeVerifyCode("7F3K-92QA-XM4")).toBeNull();
    expect(normalizeVerifyCode("7F3K-92QA-XM4P-0")).toBeNull();
    expect(normalizeVerifyCode("7".repeat(200))).toBeNull();
  });

  it("recusa letras fora do alfabeto (I, L, O, U), símbolos e texto qualquer", () => {
    // O servidor não troca O por 0 nem I/L por 1: aqui também não.
    expect(normalizeVerifyCode("7F3K-92QA-XM4O")).toBeNull();
    expect(normalizeVerifyCode("7F3K-92QA-XM4I")).toBeNull();
    expect(normalizeVerifyCode("7F3K-92QA-XM4L")).toBeNull();
    expect(normalizeVerifyCode("7F3K-92QA-XM4U")).toBeNull();
    expect(normalizeVerifyCode("<script>x</a>")).toBeNull();
    expect(normalizeVerifyCode("7F3K/92QA/XM4P")).toBeNull();
    expect(normalizeVerifyCode(null)).toBeNull();
    expect(normalizeVerifyCode(undefined)).toBeNull();
  });

  it("formata em grupos de 4", () => {
    expect(formatVerifyCode("7F3K92QAXM4P")).toBe("7F3K-92QA-XM4P");
  });

  it("lê o parâmetro da URL (codificado ou não) e recusa o que não é código", () => {
    expect(parseVerifyCodeParam("7F3K-92QA-XM4P")).toBe("7F3K92QAXM4P");
    expect(parseVerifyCodeParam("7f3k%2092qa%20xm4p")).toBe("7F3K92QAXM4P");
    expect(parseVerifyCodeParam("Golpe%20ligue%20para%200800")).toBeNull();
    expect(parseVerifyCodeParam("%E0%A4%A")).toBeNull();
    expect(parseVerifyCodeParam(["7F3K", "92QA"])).toBeNull();
    expect(parseVerifyCodeParam(undefined)).toBeNull();
  });
});
