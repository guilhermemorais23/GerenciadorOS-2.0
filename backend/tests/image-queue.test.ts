// Fila do sharp (withImageSlot): no máximo IMAGE_LIMITS.maxConcurrent imagens processando
// e no máximo IMAGE_LIMITS.maxQueued esperando. Fila cheia: 503 BUSY, sem vazar vaga.
import { afterEach, describe, expect, it } from "vitest";
import { AppError } from "../src/errors/app-error.js";
import {
  IMAGE_LIMITS,
  imageQueueStateForTests,
  processPhoto,
  withImageSlot,
} from "../src/modules/storage/images.js";

/** Promessa que o teste resolve quando quiser (simula um processamento demorado). */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Deixa as promessas pendentes andarem (microtarefas). */
const flush = () => new Promise((r) => setImmediate(r));

afterEach(() => {
  // Nenhum teste pode deixar vaga presa para o próximo.
  expect(imageQueueStateForTests()).toEqual({ running: 0, waiting: 0 });
});

describe("fila de processamento de imagens", () => {
  it("tem teto de 2 processando e 20 esperando", () => {
    expect(IMAGE_LIMITS.maxConcurrent).toBe(2);
    expect(IMAGE_LIMITS.maxQueued).toBe(20);
  });

  it("fila cheia dá 503 BUSY; depois de soltar, tudo volta a andar", async () => {
    // Segura as 2 vagas com processamentos que só terminam quando o teste mandar.
    const holds = [deferred(), deferred()];
    const running = holds.map((h) => withImageSlot(() => h.promise.then(() => "segurou")));
    await flush();
    expect(imageQueueStateForTests()).toEqual({ running: 2, waiting: 0 });

    // Enche a fila de espera.
    const queued = Array.from({ length: IMAGE_LIMITS.maxQueued }, (_, i) =>
      withImageSlot(async () => i),
    );
    await flush();
    expect(imageQueueStateForTests()).toEqual({ running: 2, waiting: IMAGE_LIMITS.maxQueued });

    // O próximo pedido é recusado na hora, com mensagem amigável.
    let worked = false;
    const refused = await withImageSlot(async () => {
      worked = true;
    }).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(AppError);
    expect(refused).toMatchObject({ statusCode: 503, code: "BUSY" });
    expect((refused as AppError).message).toMatch(/Tente de novo/);
    expect(worked).toBe(false);
    // A recusa não ocupou nem liberou vaga.
    expect(imageQueueStateForTests()).toEqual({ running: 2, waiting: IMAGE_LIMITS.maxQueued });

    // Solta as vagas: quem esperava roda, em ordem.
    holds.forEach((h) => h.resolve());
    expect(await Promise.all(running)).toEqual(["segurou", "segurou"]);
    expect(await Promise.all(queued)).toEqual(
      Array.from({ length: IMAGE_LIMITS.maxQueued }, (_, i) => i),
    );
    expect(imageQueueStateForTests()).toEqual({ running: 0, waiting: 0 });

    // E um pedido novo volta a ser aceito.
    expect(await withImageSlot(async () => "ok")).toBe("ok");
  });

  it("erro dentro do processamento devolve a vaga", async () => {
    await expect(
      withImageSlot(async () => {
        throw new Error("falhou");
      }),
    ).rejects.toThrow("falhou");
    expect(imageQueueStateForTests()).toEqual({ running: 0, waiting: 0 });
  });

  it("upload com a fila cheia responde 503 BUSY (não 415 de imagem inválida)", async () => {
    const holds = [deferred(), deferred()];
    const running = holds.map((h) => withImageSlot(() => h.promise));
    const queued = Array.from({ length: IMAGE_LIMITS.maxQueued }, () =>
      withImageSlot(async () => undefined),
    );
    await flush();
    // JPEG mínimo: passa na checagem dos bytes iniciais e chega na fila.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
    await expect(processPhoto(jpeg)).rejects.toMatchObject({ statusCode: 503, code: "BUSY" });
    holds.forEach((h) => h.resolve());
    await Promise.all([...running, ...queued]);
  });
});
