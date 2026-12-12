# Imagem da API para hospedagem (ver docs/DEPLOY-RAILWAY.md).

# 1) Compila o TypeScript e deixa só as dependências de produção.
FROM node:24-bookworm-slim AS build
WORKDIR /app
# O Prisma precisa do OpenSSL para gerar o cliente e aplicar as migrações.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# O "npm ci" já gera o Prisma Client (postinstall), por isso o schema vem antes.
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npx prisma generate && npm run build && npm prune --omit=dev --ignore-scripts

# 2) Imagem final, sem código-fonte nem ferramentas de desenvolvimento.
FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# "::" atende IPv4 e IPv6 (a rede interna da Railway usa os dois).
ENV NODE_ENV=production HOST=:: PORT=3333
COPY --from=build /app/package.json /app/prisma.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/dist ./dist
EXPOSE 3333
# Roda como root porque o volume da Railway pertence ao root e a API precisa gravar nele.
# As migrações rodam aqui, e não na construção: o banco fica no volume, que só existe quando o
# serviço inicia. Se uma migração falhar, a API não sobe. O "exec" deixa a API receber o aviso
# de desligamento e encerrar direito.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/server.js"]
