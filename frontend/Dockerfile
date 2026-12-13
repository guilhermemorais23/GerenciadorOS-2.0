# Imagem das telas para hospedagem (ver docs/DEPLOY-RAILWAY.md).
FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Endereço interno da API, lido na construção: mudou o valor, precisa publicar de novo.
ARG API_INTERNAL_URL
# Vazio de propósito: o navegador chama /api no endereço do próprio site, e o Next repassa.
ENV NEXT_PUBLIC_API_URL="" NEXT_TELEMETRY_DISABLED=1
# Sem o endereço da API o site subiria sem funcionar; melhor parar aqui e dizer o motivo.
RUN test -n "$API_INTERNAL_URL" || (echo "Defina a variável API_INTERNAL_URL" && exit 1)
RUN API_INTERNAL_URL="$API_INTERNAL_URL" npm run build
ENV NODE_ENV=production
# As telas não gravam dados: rodam com um usuário comum, dono só da pasta gerada pelo Next.
RUN chown -R node:node .next
USER node
EXPOSE 3000
# Usa a porta da variável PORT, definida pela hospedagem (padrão 3000).
CMD ["node_modules/.bin/next", "start"]
