# Gerenciador OS 2.0

Produto SaaS de gestão de ordens de serviço (OS), pensado para atender múltiplas empresas a partir de uma base de produto compartilhada, com dados isolados por organização.

## Objetivo
Evoluir a versão atual do Gerenciador OS para um produto comercial reutilizável: experiência administrativa para gestores e experiência mobile-first para técnicos, com configuração por empresa.

## Status
**Fase B — Autenticação concluída**

- Frontend: todas as telas com layout global (menu lateral, barra superior, botão Voltar). As telas ainda usam **dados de demonstração**.
- Backend: API Fastify + Prisma + SQLite local, com login, sessões, papéis/permissões e isolamento entre empresas. Ainda **sem rotas de cadastro** (Fase C em diante).
- O sistema exige login. O `npm run db:seed` mostra o usuário demo e a senha.

## Rodar localmente

São dois processos, cada um no seu terminal (Node.js 22+):

```bash
# Terminal 1 — API (http://127.0.0.1:3333)
cd backend
npm install
cp .env.example .env
npm run db:migrate
npm run db:seed        # dados fictícios + login demo (mostra a senha)
npm run dev

# Terminal 2 — Frontend (http://localhost:6001)
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Detalhes: [backend/README.md](backend/README.md) e [frontend/README.md](frontend/README.md).

## Documentação
- [Visão do produto](docs/PRODUCT_VISION.md)
- [Arquitetura inicial](docs/ARCHITECTURE.md)
- [Estratégia multiempresa](docs/MULTI_TENANT.md)
- [Roadmap](docs/ROADMAP.md)
- [Inventário de telas](docs/SCREEN_INVENTORY.md)
- [Direção UX](docs/DESIGN_UX_DIRECTION.md)
- [Frontend e instruções](frontend/README.md)
- [Backend](backend/README.md)

## Princípios
1. Não quebrar nem substituir prematuramente o sistema atualmente entregue.
2. Reutilizar código existente quando sólido e adequado.
3. Segurança e isolamento de dados desde o início.
4. Uma base de código; configurações por empresa, sem forks por cliente.
5. UX distinta para Administrador e Técnico.
6. Entregar em incrementos testáveis.

## Stack
- **Frontend:** Next.js (App Router), React, TypeScript, Lucide, CSS próprio com tokens.
- **Backend:** Node.js, TypeScript, Fastify, Prisma, SQLite (desenvolvimento), Zod, Vitest.
