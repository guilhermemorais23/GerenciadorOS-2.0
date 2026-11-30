import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";

const env = {
  host: process.env.API_HOST ?? "0.0.0.0",
  port: Number(process.env.API_PORT ?? 3333),
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? "http://localhost:3000",
};

const app = Fastify({ logger: true });

await app.register(helmet);
await app.register(cors, { origin: env.frontendOrigin });
await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });

app.get("/health", async () => ({
  status: "ok",
  service: "gerenciador-os-api",
  timestamp: new Date().toISOString(),
}));

app.setErrorHandler((error, _request, reply) => {
  app.log.error(error);
  reply.status(error.statusCode ?? 500).send({
    error: "INTERNAL_SERVER_ERROR",
    message: "Não foi possível processar a solicitação.",
  });
});

try {
  await app.listen({ host: env.host, port: env.port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}