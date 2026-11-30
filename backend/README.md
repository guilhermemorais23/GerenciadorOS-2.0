# Backend — Gerenciador OS 2.0

API em Node.js + TypeScript + Fastify, com PostgreSQL e Prisma para persistência.

## Pré-requisitos
- Node.js 20+
- PostgreSQL 15+ (local ou gerenciado)

## Setup local
1. Entre na pasta `backend`.
2. Copie `.env.example` para `.env` e preencha `DATABASE_URL`.
3. Instale as dependências: `npm install`.
4. Gere o client: `npm run prisma:generate`.
5. Crie a primeira migration: `npm run prisma:migrate`.
6. Inicie em modo desenvolvimento: `npm run dev`.

A API inicial responde em `http://localhost:3333/health`.

## Estrutura
- `src/server.ts`: inicialização Fastify, middleware de segurança e endpoint de saúde.
- `prisma/schema.prisma`: modelos iniciais com vínculo obrigatório de organização.
- `.env.example`: variáveis necessárias para desenvolvimento (sem credenciais reais).

## Modelos iniciais
Organization, User, Customer, Technician, Service e WorkOrder.

## Segurança e tenancy
- Registros operacionais possuem vínculo com organização.
- Organização ativa deve vir da sessão autenticada e ser validada no backend.
- Nunca usar organizationId enviado no body como prova de autorização.
- Queries futuras devem filtrar por organizationId e validar ownership dos IDs relacionados.
- Autenticação e autorização ainda não estão implementadas; não expor endpoints de negócio antes disso.

## Próximos incrementos
1. Validação de ambiente e conexão Prisma.
2. Autenticação (hash de senha, login, sessão/token e refresh/revogação).
3. Contexto de tenant e middleware de autorização.
4. CRUD de clientes, técnicos e serviços.
5. Fluxo de OS e agenda.
6. Testes de isolamento de tenant e regras operacionais.

## Status
Scaffold inicial do backend. Ainda não é uma API pronta para produção.