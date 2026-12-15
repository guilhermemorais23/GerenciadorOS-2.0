// Testes do PDF da OS (Fase E, parte B): fotos (tipo real, tamanho, limite, isolamento),
// assinatura, geração na conclusão (5 modelos, versões, falha e "gerar de novo"),
// verificação pública (válido/substituído/inexistente, sem dados pessoais), pedido de envio
// (OS concluída e PDF pronto) e Configurações › Relatório PDF.
import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "../src/database.js";
import { MemoryMailer } from "../src/modules/alerts/mailer.js";
import { REPORT_TEMPLATES } from "../src/modules/reports/report-data.js";
import { normalizeVerifyCode } from "../src/modules/reports/verify-code.js";
import { MemoryStorage, isValidKey } from "../src/modules/storage/file-storage.js";
import { detectImageType } from "../src/modules/storage/images.js";
import { createTestOrganization, createTestUser, loginAs, testApp } from "./helpers.js";

/** Armazenamento que pode ser "quebrado" para simular falha ao gravar o PDF. */
class FlakyStorage extends MemoryStorage {
  failReports = false;
  override async put(key: string, data: Buffer) {
    if (this.failReports && key.includes("/reports/")) throw new Error("disco cheio");
    return super.put(key, data);
  }
}

let app: FastifyInstance;
let prisma: PrismaClient;
const mailer = new MemoryMailer();
const storage = new FlakyStorage();

beforeAll(async () => {
  ({ app, prisma } = await testApp(
    { LOGIN_RATE_LIMIT_MAX: "1000", RATE_LIMIT_MAX: "10000", APP_URL: "https://app.exemplo.com" },
    undefined,
    mailer,
    storage,
  ));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
const call = (cookie: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });
const upload = (
  cookie: string,
  method: Method,
  url: string,
  body: Buffer,
  type = "image/jpeg",
  extra: Record<string, string> = {},
) =>
  app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie, "content-type": type, ...extra },
    payload: body,
  });
/** Legenda vai no cabeçalho x-photo-caption, codificada (não na URL). */
const caption = (text: string) => ({ "x-photo-caption": encodeURIComponent(text) });

/** JPEG de verdade (com EXIF, para conferir que os metadados somem). */
async function jpeg(width = 1200, height = 900) {
  return sharp({ create: { width, height, channels: 3, background: "#3a7bd5" } })
    .withMetadata({ exif: { IFD0: { Make: "CameraTeste", Model: "GPS-123" } } })
    .jpeg()
    .toBuffer();
}

/** Assinatura PNG com um traço (como o canvas do celular manda). */
async function signaturePng(blank = false) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120">${
    blank
      ? ""
      : '<path d="M10 80 C 60 10, 120 10, 390 60" stroke="#123" stroke-width="5" fill="none"/>'
  }</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

async function company(name = "Climatiza Bem Serviços Ltda") {
  const org = await createTestOrganization(prisma, name);
  const owner = await createTestUser(prisma, org.id, {
    role: "OWNER",
    email: `dono-${org.id}@teste.local`,
  });
  const manager = await createTestUser(prisma, org.id, { role: "MANAGER" });
  const finance = await createTestUser(prisma, org.id, { role: "FINANCE" });
  const techUser = await createTestUser(prisma, org.id, { role: "TECHNICIAN", name: "Carlos" });
  const tech = await prisma.technician.create({
    data: { organizationId: org.id, name: "Carlos Henrique Alves", userId: techUser.id },
  });
  const customer = await prisma.customer.create({
    data: {
      organizationId: org.id,
      type: "PERSON",
      name: "Mariana Souza Lima",
      document: "12345678909",
      phone: "11912345678",
      email: "mariana@exemplo.com",
      address: "Av. Brasil, 1500",
    },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Limpeza de split", basePriceCents: 18000 },
  });
  const cookies = {
    owner: (await loginAs(app, owner.email)).cookie,
    manager: (await loginAs(app, manager.email)).cookie,
    finance: (await loginAs(app, finance.email)).cookie,
    tech: (await loginAs(app, techUser.email)).cookie,
  };
  return { org, owner, tech, customer, service, cookies };
}
type Company = Awaited<ReturnType<typeof company>>;

async function createOrder(c: Company) {
  const res = await call(c.cookies.owner, "POST", "/work-orders", {
    customerId: c.customer.id,
    title: "Ar-condicionado pingando",
    technicianId: c.tech.id,
    serviceId: c.service.id,
    items: [
      { kind: "SERVICE", serviceId: c.service.id, quantity: 1 },
      { kind: "MATERIAL", description: "Cabo PP 2x1,5", quantity: 1.5, unitPriceCents: 333 },
    ],
  });
  if (res.statusCode !== 201) throw new Error(`criar OS: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; code: string };
}

async function start(c: Company, id: string) {
  const res = await call(c.cookies.tech, "POST", `/work-orders/${id}/status`, {
    status: "IN_PROGRESS",
  });
  expect(res.statusCode).toBe(200);
}

async function complete(c: Company, id: string, cookie = c.cookies.tech) {
  const res = await call(cookie, "POST", `/work-orders/${id}/status`, { status: "COMPLETED" });
  expect(res.statusCode).toBe(200);
  return res.json();
}

async function reportsOf(c: Company, id: string) {
  return (await call(c.cookies.owner, "GET", `/work-orders/${id}/reports`)).json().data as {
    id: string;
    version: number;
    status: string;
    current: boolean;
    sha256: string;
    verifyCode: string;
    verifyUrl: string;
    template: string;
  }[];
}

// ------------------------------------------------------------------ unidades
describe("peças puras", () => {
  it("identifica JPEG/PNG/WEBP pelos bytes; texto disfarçado não passa", async () => {
    expect(detectImageType(await jpeg(10, 10))).toBe("jpeg");
    expect(
      detectImageType(
        await sharp(await jpeg(10, 10))
          .png()
          .toBuffer(),
      ),
    ).toBe("png");
    expect(
      detectImageType(
        await sharp(await jpeg(10, 10))
          .webp()
          .toBuffer(),
      ),
    ).toBe("webp");
    expect(detectImageType(Buffer.from("<script>alert(1)</script>"))).toBeNull();
    expect(detectImageType(Buffer.from("%PDF-1.7"))).toBeNull();
  });

  it("chave de arquivo só no formato do servidor (sem ../ nem barra invertida)", () => {
    expect(isValidKey("cabc123/photos/0123456789abcdef0123456789abcdef.jpg")).toBe(true);
    expect(isValidKey("cabc123/photos/../../etc/passwd")).toBe(false);
    expect(isValidKey("cabc123\\photos\\x.jpg")).toBe(false);
    expect(isValidKey("cabc123/outros/0123456789abcdef0123456789abcdef.jpg")).toBe(false);
  });

  it("código de verificação: normaliza e recusa formato errado", () => {
    expect(normalizeVerifyCode("7f3k-92qa-xm4p")).toBe("7F3K92QAXM4P");
    expect(normalizeVerifyCode("7F3K92QAXM4")).toBeNull();
    expect(normalizeVerifyCode("7F3K-92QA-XM4O")).toBeNull(); // O não existe no alfabeto
  });
});

// ------------------------------------------------------------------ fotos
describe("fotos de antes e depois", () => {
  it("técnico envia foto: vira JPEG até 1600 px, sem metadados; lista e baixa", async () => {
    const c = await company();
    const os = await createOrder(c);
    const res = await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=BEFORE`,
      await jpeg(3000, 2000),
      "image/jpeg",
      caption("Evaporadora suja"),
    );
    expect(res.statusCode).toBe(201);
    const photo = res.json();
    expect(photo).toMatchObject({
      phase: "BEFORE",
      caption: "Evaporadora suja",
      width: 1600,
      height: 1067,
    });
    const file = await call(c.cookies.tech, "GET", `/work-orders/${os.id}/photos/${photo.id}/file`);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/jpeg");
    expect(file.headers["cache-control"]).toBe("private, no-store");
    const meta = await sharp(file.rawPayload).metadata();
    expect(meta.exif).toBeUndefined();
    const stored = await prisma.workOrderPhoto.findUniqueOrThrow({ where: { id: photo.id } });
    expect(stored.fileKey.startsWith(`${c.org.id}/photos/`)).toBe(true);
    expect(stored.fileKey).not.toContain("Evaporadora");
    const list = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}/photos`)).json();
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).not.toHaveProperty("fileKey");
  });

  it("recusa arquivo que não é imagem (mesmo dizendo ser JPEG), vazio e grande demais", async () => {
    const c = await company();
    const os = await createOrder(c);
    const url = `/work-orders/${os.id}/photos?phase=AFTER`;
    const fake = await upload(
      c.cookies.tech,
      "POST",
      url,
      Buffer.from("<html>não sou foto</html>"),
    );
    expect(fake.statusCode).toBe(415);
    // Começa como JPEG mas está corrompido: falha na decodificação, também 415.
    const broken = await upload(
      c.cookies.tech,
      "POST",
      url,
      Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]),
    );
    expect(broken.statusCode).toBe(415);
    const huge = await upload(c.cookies.tech, "POST", url, Buffer.alloc(9 * 1024 * 1024, 1));
    expect(huge.statusCode).toBe(413);
    const noPhase = await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos`,
      await jpeg(10, 10),
    );
    expect(noPhase.statusCode).toBe(400);
    expect(await prisma.workOrderPhoto.count({ where: { workOrderId: os.id } })).toBe(0);
  });

  it("no máximo 4 de antes e 4 de depois; apagar libera vaga", async () => {
    const c = await company();
    const os = await createOrder(c);
    const img = await jpeg(200, 150);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await upload(
        c.cookies.tech,
        "POST",
        `/work-orders/${os.id}/photos?phase=BEFORE`,
        img,
      );
      expect(res.statusCode).toBe(201);
      ids.push(res.json().id);
    }
    const fifth = await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=BEFORE`,
      img,
    );
    expect(fifth.statusCode).toBe(409);
    expect(fifth.json().error.code).toBe("PHOTO_LIMIT");
    const after = await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=AFTER`,
      img,
    );
    expect(after.statusCode).toBe(201);
    const del = await call(c.cookies.tech, "DELETE", `/work-orders/${os.id}/photos/${ids[0]}`);
    expect(del.statusCode).toBe(204);
    const again = await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=BEFORE`,
      img,
    );
    expect(again.statusCode).toBe(201);
  });

  it("isolamento: outra empresa e outro técnico não veem nem baixam; financeiro não envia", async () => {
    const a = await company();
    const b = await company("Outra Empresa");
    const os = await createOrder(a);
    const photo = (
      await upload(
        a.cookies.tech,
        "POST",
        `/work-orders/${os.id}/photos?phase=BEFORE`,
        await jpeg(50, 50),
      )
    ).json();
    for (const url of [
      `/work-orders/${os.id}/photos`,
      `/work-orders/${os.id}/photos/${photo.id}/file`,
    ]) {
      expect((await call(b.cookies.owner, "GET", url)).statusCode).toBe(404);
      expect((await call(b.cookies.tech, "GET", url)).statusCode).toBe(404);
    }
    const otherTechUser = await createTestUser(prisma, a.org.id, { role: "TECHNICIAN" });
    await prisma.technician.create({
      data: { organizationId: a.org.id, name: "Outro técnico", userId: otherTechUser.id },
    });
    const other = (await loginAs(app, otherTechUser.email)).cookie;
    expect(
      (await call(other, "GET", `/work-orders/${os.id}/photos/${photo.id}/file`)).statusCode,
    ).toBe(404);
    const byFinance = await upload(
      a.cookies.finance,
      "POST",
      `/work-orders/${os.id}/photos?phase=BEFORE`,
      await jpeg(50, 50),
    );
    expect(byFinance.statusCode).toBe(403);
    // Foto de uma OS não é lida pelo id de outra OS da mesma empresa.
    const os2 = await createOrder(a);
    expect(
      (await call(a.cookies.owner, "GET", `/work-orders/${os2.id}/photos/${photo.id}/file`))
        .statusCode,
    ).toBe(404);
  });
});

// ------------------------------------------------------------------ assinatura
describe("assinatura na tela", () => {
  it("grava, troca a anterior, registra no histórico; recusa em branco e não-PNG", async () => {
    const c = await company();
    const os = await createOrder(c);
    const url = `/work-orders/${os.id}/signatures/CUSTOMER`;
    const blank = await call(c.cookies.tech, "PUT", url, {
      signerName: "Mariana",
      image: await signaturePng(true),
    });
    expect(blank.statusCode).toBe(400);
    expect(blank.json().error.code).toBe("EMPTY_SIGNATURE");
    const jpg = `data:image/jpeg;base64,${(await jpeg(20, 20)).toString("base64")}`;
    expect(
      (await call(c.cookies.tech, "PUT", url, { signerName: "Mariana", image: jpg })).statusCode,
    ).toBe(415);

    const first = await call(c.cookies.tech, "PUT", url, {
      signerName: "Mariana Lima",
      image: await signaturePng(),
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ role: "CUSTOMER", signerName: "Mariana Lima" });
    const second = await call(c.cookies.tech, "PUT", url, {
      signerName: "Mariana S. Lima",
      image: await signaturePng(),
    });
    expect(second.statusCode).toBe(200);
    expect(await prisma.workOrderSignature.count({ where: { workOrderId: os.id } })).toBe(1);
    const file = await call(c.cookies.owner, "GET", `${url}/file`);
    expect(file.headers["content-type"]).toBe("image/png");
    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.events.filter((e: { type: string }) => e.type === "SIGNED")).toHaveLength(2);
  });

  it("OS concluída não recebe foto nem assinatura (só reabrindo)", async () => {
    const c = await company();
    const os = await createOrder(c);
    await start(c, os.id);
    await complete(c, os.id);
    const res = await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=AFTER`,
      await jpeg(30, 30),
    );
    expect(res.statusCode).toBe(409);
    const sig = await call(c.cookies.tech, "PUT", `/work-orders/${os.id}/signatures/CUSTOMER`, {
      signerName: "Mariana",
      image: await signaturePng(),
    });
    expect(sig.statusCode).toBe(409);
  });
});

// ------------------------------------------------------------------ geração
describe("geração do PDF na conclusão", () => {
  it("concluir gera a versão 1 com fotos, assinatura, número da OS e hash do arquivo", async () => {
    const c = await company();
    const os = await createOrder(c);
    await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      workPerformed: "Limpeza da evaporadora e troca do capacitor.",
      technicianNotes: "Recomendada limpeza a cada 6 meses.",
    });
    await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      paymentMethod: "PIX",
      paymentStatus: "PAID",
      warrantyDays: 90,
    });
    await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=BEFORE`,
      await jpeg(),
      "image/jpeg",
      caption("Antes"),
    );
    await upload(
      c.cookies.tech,
      "POST",
      `/work-orders/${os.id}/photos?phase=AFTER`,
      await jpeg(),
      "image/jpeg",
      caption("Depois"),
    );
    await call(c.cookies.tech, "PUT", `/work-orders/${os.id}/signatures/CUSTOMER`, {
      signerName: "Mariana Souza Lima",
      image: await signaturePng(),
    });
    await start(c, os.id);
    const done = await complete(c, os.id);
    expect(done.latestReport).toMatchObject({ version: 1, status: "READY" });
    // Quem concluiu foi o técnico: ele não envia (só a gestão).
    expect(done.permissions.canSendReport).toBe(false);
    const ownerView = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(ownerView.permissions.canSendReport).toBe(true);

    const [report] = await reportsOf(c, os.id);
    expect(report).toMatchObject({
      version: 1,
      status: "READY",
      current: true,
      template: "CLASSIC",
    });
    expect(report!.verifyUrl).toBe(`https://app.exemplo.com/v/${report!.verifyCode}`);
    // O técnico NÃO baixa o PDF (mostra pagamento): 403, e o detalhe avisa pela permissão.
    const techPdf = await call(
      c.cookies.tech,
      "GET",
      `/work-orders/${os.id}/reports/${report!.id}/pdf?download=1`,
    );
    expect(techPdf.statusCode).toBe(403);
    expect(techPdf.json().error.code).toBe("FORBIDDEN");
    expect(techPdf.json().error.message).toBe("O PDF da OS fica com a gestão.");
    expect(done.permissions.canDownloadReport).toBe(false);
    expect(ownerView.permissions.canDownloadReport).toBe(true);
    // Ele continua vendo a situação do PDF (sem o arquivo).
    expect((await call(c.cookies.tech, "GET", `/work-orders/${os.id}/reports`)).statusCode).toBe(
      200,
    );
    const pdf = await call(
      c.cookies.owner,
      "GET",
      `/work-orders/${os.id}/reports/${report!.id}/pdf?download=1`,
    );
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.headers["content-disposition"]).toBe(
      'attachment; filename="Relatorio-OS-00001.pdf"',
    );
    const bytes = pdf.rawPayload;
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    // O número da OS vai nos metadados do PDF (Subject), em texto legível.
    expect(bytes.toString("latin1")).toContain("(OS-00001)");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(report!.sha256);
    const detail = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`)).json();
    expect(detail.events.some((e: { type: string }) => e.type === "REPORT_GENERATED")).toBe(true);
  });

  it("cada um dos 5 modelos gera sem erro (e guarda o modelo usado)", async () => {
    const c = await company();
    for (const template of REPORT_TEMPLATES) {
      const set = await call(c.cookies.owner, "PATCH", "/settings/report", {
        template,
        brandColor: "#0f7a55",
      });
      expect(set.statusCode).toBe(200);
      const os = await createOrder(c);
      await start(c, os.id);
      await complete(c, os.id);
      const [report] = await reportsOf(c, os.id);
      expect(report).toMatchObject({ status: "READY", template });
    }
  });

  it("reabrir e concluir de novo gera v2; v1 fica substituída (verificação diz isso)", async () => {
    const c = await company();
    const os = await createOrder(c);
    await start(c, os.id);
    await complete(c, os.id);
    const [v1] = await reportsOf(c, os.id);
    const reopen = await call(c.cookies.manager, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "Faltou foto do depois",
    });
    expect(reopen.statusCode).toBe(200);
    // Enquanto reaberta, a v1 continua válida.
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/public/reports/${v1!.verifyCode}` })).json()
        .status,
    ).toBe("VALID");
    await complete(c, os.id, c.cookies.manager);
    const list = await reportsOf(c, os.id);
    expect(list.map((r) => [r.version, r.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    const old = await app.inject({
      method: "GET",
      url: `/api/v1/public/reports/${v1!.verifyCode.toLowerCase()}`,
    });
    expect(old.json()).toMatchObject({ status: "SUPERSEDED", version: 1, workOrder: "OS-00001" });
    const now = await app.inject({
      method: "GET",
      url: `/api/v1/public/reports/${list[0]!.verifyCode}`,
    });
    expect(now.json()).toMatchObject({ status: "VALID", version: 2, sha256: list[0]!.sha256 });
    // A versão antiga continua baixável (o documento não some).
    expect(
      (await call(c.cookies.owner, "GET", `/work-orders/${os.id}/reports/${v1!.id}/pdf`))
        .statusCode,
    ).toBe(200);
  });

  it("falha ao gerar não desfaz a conclusão: fica FAILED e 'gerar de novo' resolve", async () => {
    const c = await company();
    const os = await createOrder(c);
    await start(c, os.id);
    storage.failReports = true;
    try {
      const done = await complete(c, os.id);
      expect(done.status).toBe("COMPLETED");
      expect(done.latestReport).toMatchObject({ status: "FAILED" });
      expect(done.permissions.canRegenerateReport).toBe(true);
      expect(done.permissions.canSendReport).toBe(false);
    } finally {
      storage.failReports = false;
    }
    const retry = await call(c.cookies.tech, "POST", `/work-orders/${os.id}/reports`);
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toMatchObject({ version: 2, status: "READY", current: true });
    // Já existe PDF válido: não gera outro.
    const again = await call(c.cookies.tech, "POST", `/work-orders/${os.id}/reports`);
    expect(again.statusCode).toBe(409);
    const types = (await call(c.cookies.owner, "GET", `/work-orders/${os.id}`))
      .json()
      .events.map((e: { type: string }) => e.type);
    expect(types).toEqual(expect.arrayContaining(["REPORT_FAILED", "REPORT_GENERATED"]));
  });

  it("OS não concluída não tem PDF; PDF de outra empresa não é baixado", async () => {
    const a = await company();
    const b = await company("Outra");
    const os = await createOrder(a);
    expect((await call(a.cookies.owner, "POST", `/work-orders/${os.id}/reports`)).statusCode).toBe(
      409,
    );
    await start(a, os.id);
    await complete(a, os.id);
    const [report] = await reportsOf(a, os.id);
    expect(
      (await call(b.cookies.owner, "GET", `/work-orders/${os.id}/reports/${report!.id}/pdf`))
        .statusCode,
    ).toBe(404);
    expect((await call(b.cookies.owner, "GET", `/work-orders/${os.id}/reports`)).statusCode).toBe(
      404,
    );
  });
});

// ------------------------------------------------------------------ verificação
describe("verificação pública (QR)", () => {
  it("renomear a empresa não muda a verificação de um PDF já emitido", async () => {
    const c = await company();
    const os = await createOrder(c);
    await start(c, os.id);
    await complete(c, os.id);
    const [report] = await reportsOf(c, os.id);
    await prisma.organization.update({ where: { id: c.org.id }, data: { name: "Nome Novo SA" } });
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/public/reports/${report!.verifyCode}`,
    });
    expect(res.json().company).toBe("Climatiza Bem Serviços Ltda");
    // PDF antigo, sem nome gravado: usa o nome atual como reserva.
    await prisma.workOrderReport.updateMany({
      where: { workOrderId: os.id },
      data: { companyName: null },
    });
    const fallback = await app.inject({
      method: "GET",
      url: `/api/v1/public/reports/${report!.verifyCode}`,
    });
    expect(fallback.json().company).toBe("Nome Novo SA");
  });

  it("sem login; mostra só empresa, OS, datas, versão e hash — nada do cliente", async () => {
    const c = await company();
    const os = await createOrder(c);
    await start(c, os.id);
    await complete(c, os.id);
    const [report] = await reportsOf(c, os.id);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/public/reports/${report!.verifyCode}`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(
      [
        "code",
        "company",
        "issuedAt",
        "pageCount",
        "sha256",
        "status",
        "supersededAt",
        "version",
        "workOrder",
      ].sort(),
    );
    expect(body.company).toBe("Climatiza Bem Serviços Ltda");
    const raw = res.body;
    for (const secret of [
      "Mariana",
      "12345678909",
      "456.789",
      "Brasil",
      "mariana@",
      "18000",
      "Carlos",
    ]) {
      expect(raw).not.toContain(secret);
    }
  });

  it("código inexistente, malformado ou de versão que falhou: 404", async () => {
    for (const code of ["AAAA-BBBB-CCCC", "xyz", "../../etc"]) {
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/public/reports/${encodeURIComponent(code)}`,
      });
      expect(res.statusCode).toBe(404);
    }
    const failed = await prisma.workOrderReport.findFirst({ where: { status: "FAILED" } });
    expect(failed).not.toBeNull();
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/public/reports/${failed!.verifyCode}`,
    });
    expect(res.statusCode).toBe(404);
  });
});

// ------------------------------------------------------------------ envio
// O envio em si (fila, quem envia, deduplicação, tentativas, limites, histórico e sino)
// está em tests/report-delivery.test.ts.
describe("envio por e-mail", () => {
  it("se a geração mais nova falhou, não envia a versão antiga (pede para gerar de novo)", async () => {
    const c = await company();
    const os = await createOrder(c);
    await start(c, os.id);
    await complete(c, os.id);
    const reopen = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/reopen`, {
      reason: "Faltou um item",
    });
    expect(reopen.statusCode).toBe(200);
    storage.failReports = true;
    try {
      await complete(c, os.id);
    } finally {
      storage.failReports = false;
    }
    const versions = await reportsOf(c, os.id);
    expect(versions.map((r) => r.status)).toEqual(expect.arrayContaining(["READY", "FAILED"]));
    const res = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/reports/send`, {
      to: "cliente@exemplo.com",
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("REPORT_NOT_READY");
  });

  it("OS não concluída não envia", async () => {
    const c = await company();
    const os = await createOrder(c);
    const res = await call(c.cookies.owner, "POST", `/work-orders/${os.id}/reports/send`, {
      to: "a@b.com",
    });
    expect(res.statusCode).toBe(409);
  });
});

// ------------------------------------------------------------------ configurações
describe("Configurações › Relatório PDF", () => {
  it("dono configura modelo, cor, dados e logo; gestor e técnico não", async () => {
    const c = await company();
    const res = await call(c.cookies.owner, "PATCH", "/settings/report", {
      template: "BAND",
      brandColor: "#C2410C",
      document: "12.345.678/0001-90",
      phone: "(11) 99876-5432",
      email: "contato@climatiza.com.br",
      address: "Rua das Palmeiras, 210",
      warrantyTerms: "Não cobre mau uso.",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      template: "BAND",
      brandColor: "#c2410c",
      document: "12345678000190",
      hasLogo: false,
    });
    expect(
      (await call(c.cookies.owner, "PATCH", "/settings/report", { brandColor: "vermelho" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call(c.cookies.owner, "PATCH", "/settings/report", { template: "OUTRO" })).statusCode,
    ).toBe(400);
    for (const cookie of [c.cookies.manager, c.cookies.tech, c.cookies.finance]) {
      expect(
        (await call(cookie, "PATCH", "/settings/report", { template: "FORM" })).statusCode,
      ).toBe(403);
      expect((await call(cookie, "GET", "/settings/report")).statusCode).toBe(403);
    }

    const logoPng = await sharp({
      create: { width: 1200, height: 400, channels: 4, background: "#00000000" },
    })
      .png()
      .toBuffer();
    const logo = await upload(
      c.cookies.owner,
      "PUT",
      "/settings/report/logo",
      logoPng,
      "image/png",
    );
    expect(logo.statusCode).toBe(200);
    expect(logo.json().hasLogo).toBe(true);
    const got = await call(c.cookies.owner, "GET", "/settings/report/logo");
    expect((await sharp(got.rawPayload).metadata()).width).toBe(600);
    const notImage = await upload(
      c.cookies.owner,
      "PUT",
      "/settings/report/logo",
      Buffer.from("GIF89a..."),
      "image/png",
    );
    expect(notImage.statusCode).toBe(415);

    for (const template of REPORT_TEMPLATES) {
      const sample = await call(
        c.cookies.owner,
        "GET",
        `/settings/report/sample?template=${template}&color=%230f7a55`,
      );
      expect(sample.statusCode).toBe(200);
      expect(sample.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    }
    const removed = await call(c.cookies.owner, "DELETE", "/settings/report/logo");
    expect(removed.json().hasLogo).toBe(false);
  });
});

describe("Configurações › Relatório PDF: interruptores sim/não", () => {
  const OPTIONS = [
    "showPrices",
    "showPayment",
    "showTechnicianSignature",
    "showPhotos",
    "showTechnicianNotes",
    "showCustomerDocument",
    "showTimes",
  ];

  it("começam ligados; o dono liga e desliga; valor que não é sim/não é recusado", async () => {
    const c = await company();
    const got = (await call(c.cookies.owner, "GET", "/settings/report")).json();
    for (const option of OPTIONS) expect(got[option], option).toBe(true);
    // Fase G: o interruptor dos equipamentos existe e começa ligado.
    expect(got.showEquipment).toBe(true);
    const off = await call(c.cookies.owner, "PATCH", "/settings/report", {
      showPrices: false,
      showTimes: false,
    });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toMatchObject({ showPrices: false, showTimes: false, showPayment: true });
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: c.org.id } });
    expect(stored).toMatchObject({ reportShowPrices: false, reportShowTimes: false });
    expect(
      (await call(c.cookies.owner, "PATCH", "/settings/report", { showPrices: "não" })).statusCode,
    ).toBe(400);
    expect(
      (await call(c.cookies.manager, "PATCH", "/settings/report", { showPrices: true })).statusCode,
    ).toBe(403);
  });

  it("'Ver exemplo' usa os salvos e aceita os da consulta (antes de salvar)", async () => {
    const c = await company();
    await call(c.cookies.owner, "PATCH", "/settings/report", { showPayment: false });
    const texts = async (query: string) => {
      const written: string[] = [];
      const original = PDFDocument.prototype.text;
      const spy = vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (
        this: PDFKit.PDFDocument,
        ...args: unknown[]
      ) {
        if (typeof args[0] === "string") written.push(args[0]);
        return (original as (...a: unknown[]) => PDFKit.PDFDocument).apply(this, args);
      });
      try {
        const res = await call(c.cookies.owner, "GET", `/settings/report/sample?${query}`);
        expect(res.statusCode).toBe(200);
      } finally {
        spy.mockRestore();
      }
      return written.join("\n");
    };
    // Salvo: pagamento desligado.
    expect(await texts("template=CLASSIC")).not.toContain("Pix");
    // A consulta manda ligar o pagamento e desligar as fotos.
    const preview = await texts("template=CLASSIC&showPayment=true&showPhotos=0");
    expect(preview).toContain("Pix");
    expect(preview).not.toContain("Evaporadora suja");
    expect(
      (await call(c.cookies.owner, "GET", "/settings/report/sample?showPhotos=talvez")).statusCode,
    ).toBe(400);
  });

  it("o PDF da OS respeita os interruptores da empresa", async () => {
    const c = await company();
    await call(c.cookies.owner, "PATCH", "/settings/report", {
      showPrices: false,
      showPayment: false,
      showTechnicianNotes: false,
      showCustomerDocument: false,
    });
    const os = await createOrder(c);
    await call(c.cookies.tech, "PATCH", `/work-orders/${os.id}`, {
      technicianNotes: "Observação secreta do técnico",
    });
    await call(c.cookies.owner, "PATCH", `/work-orders/${os.id}`, {
      paymentMethod: "PIX",
      paymentStatus: "PAID",
    });
    await start(c, os.id);
    const written: string[] = [];
    const original = PDFDocument.prototype.text;
    const spy = vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (
      this: PDFKit.PDFDocument,
      ...args: unknown[]
    ) {
      if (typeof args[0] === "string") written.push(args[0]);
      return (original as (...a: unknown[]) => PDFKit.PDFDocument).apply(this, args);
    });
    try {
      const done = await complete(c, os.id);
      expect(done.latestReport).toMatchObject({ status: "READY" });
    } finally {
      spy.mockRestore();
    }
    const all = written.join("\n");
    expect(all).toContain("Ar-condicionado pingando");
    for (const hidden of ["Observação secreta", "Pix", "R$", "CPF", "Total"]) {
      expect(all, hidden).not.toContain(hidden);
    }
  });
});

describe("limites do corpo nos uploads", () => {
  it("sem login: 401 antes de ler o corpo; rota que não é upload não aceita 2 MB de imagem", async () => {
    const c = await company();
    const os = await createOrder(c);
    const big = Buffer.alloc(2 * 1024 * 1024, 0xff);
    const anon = await app.inject({
      method: "POST",
      url: `/api/v1/work-orders/${os.id}/photos?phase=BEFORE`,
      headers: { "content-type": "image/jpeg" },
      payload: big,
    });
    expect(anon.statusCode).toBe(401);
    // Rotas comuns destes módulos ficam no limite geral (1 MB), mesmo com corpo "imagem".
    const notUpload = await upload(c.cookies.owner, "PATCH", "/settings/report", big);
    expect(notUpload.statusCode).toBe(413);
    const regenBig = await upload(c.cookies.owner, "POST", `/work-orders/${os.id}/reports`, big);
    expect(regenBig.statusCode).toBe(413);
  });
});
