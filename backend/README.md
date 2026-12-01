# Backend — Gerenciador OS 2.0

API HTTP do Gerenciador OS 2.0. **Fase A:** base local com SQLite, sem autenticação e sem
rotas de negócio ainda — apenas a fundação (configuração, banco, erros, segurança, testes).

## Stack

| Peça                             | Para quê                                                      |
| -------------------------------- | ------------------------------------------------------------- |
| Node.js 22+ e TypeScript         | Linguagem e tipagem                                           |
| Fastify 5                        | Servidor HTTP (rápido, com logs estruturados embutidos)       |
| Prisma 7 + SQLite                | ORM e banco local em arquivo (sem instalar servidor de banco) |
| `@prisma/adapter-better-sqlite3` | Driver SQLite exigido pelo Prisma 7                           |
| Zod 4                            | Validação de entrada (params, query, body) e do `.env`        |
| Helmet, Rate Limit, CORS         | Cabeçalhos de segurança, limite por IP e origens autorizadas  |
| Vitest                           | Testes (roda TypeScript direto, rápido, ESM nativo)           |
| tsx                              | Executa TypeScript em desenvolvimento com recarga automática  |
| ESLint + Prettier                | Padrão de código e formatação                                 |

> **SQLite é escolha de desenvolvimento/MVP.** Antes de uso comercial multiempresa, revisar
> hospedagem, backup, concorrência e possível migração para banco gerenciado.

## Rodar localmente

Pré-requisito: Node.js 22 ou superior.

```bash
cd backend
npm install                 # instala dependências e gera o Prisma Client
cp .env.example .env        # cria sua configuração local (valores seguros de dev)
npm run db:migrate          # cria prisma/dev.db e aplica as migrations
npm run db:seed             # (opcional) dados fictícios de demonstração
npm run dev                 # API em http://127.0.0.1:3333
```

Teste: `curl http://127.0.0.1:3333/health` → `{"status":"ok","database":"ok",...}`

O frontend roda em `http://localhost:6001`, que já é a origem liberada em `CORS_ORIGINS`.

## Comandos

| Comando               | O que faz                                                                    |
| --------------------- | ---------------------------------------------------------------------------- |
| `npm run dev`         | Servidor em modo desenvolvimento (reinicia ao salvar)                        |
| `npm run build`       | Compila para `dist/`                                                         |
| `npm start`           | Roda a versão compilada                                                      |
| `npm test`            | Testes automatizados (usam `prisma/test.db`, recriado a cada execução)       |
| `npm run typecheck`   | Verificação de tipos                                                         |
| `npm run lint`        | ESLint                                                                       |
| `npm run format`      | Formata o código com Prettier                                                |
| `npm run db:generate` | Regenera o Prisma Client (após mudar o `schema.prisma`)                      |
| `npm run db:validate` | Valida o `schema.prisma`                                                     |
| `npm run db:migrate`  | Cria/aplica migration em desenvolvimento (pede um nome para a mudança)       |
| `npm run db:deploy`   | Aplica migrations existentes sem criar novas                                 |
| `npm run db:seed`     | Insere a empresa demo (não duplica se já existir)                            |
| `npm run db:studio`   | Abre o Prisma Studio para ver os dados no navegador                          |
| `npm run db:reset`    | **Apaga todos os dados locais** e recria o banco (o Prisma pede confirmação) |

### Resetar o banco local

`npm run db:reset` apaga `prisma/dev.db`, reaplica as migrations e roda o seed. O Prisma
pergunta antes de apagar. Afeta só o seu arquivo local — nada é enviado para fora.

## Onde fica o banco

`DATABASE_URL="file:./prisma/dev.db"` → arquivo `backend/prisma/dev.db`.
O caminho é sempre resolvido a partir da pasta `backend/` (ver `src/database.ts`), então o
banco é o mesmo independentemente de onde o comando for executado.
`*.db` e `.env` estão no `.gitignore` e **não devem ser commitados**.

## Estrutura

```text
backend/
  prisma/
    schema.prisma          modelos e decisões de modelagem (comentadas)
    migrations/            histórico de mudanças no banco (commitado)
    seed.ts                dados fictícios de demonstração
  prisma.config.ts         configuração da CLI do Prisma (lê o .env)
  src/
    server.ts              inicia o servidor (listen) e trata encerramento
    app.ts                 monta a aplicação (usado também pelos testes)
    database.ts            cria o Prisma Client com o adaptador SQLite
    config/env.ts          variáveis de ambiente validadas com Zod
    errors/                AppError + tratamento central de erros
    plugins/               CORS e segurança (Helmet, rate limit)
    modules/
      health/              GET /health
      work-orders/         numeração sequencial de OS por empresa
    shared/                constantes de status/papéis e helper de validação
    generated/prisma/      Prisma Client gerado (não commitado)
  tests/                   testes Vitest
```

Módulos de negócio (clientes, técnicos, serviços, OS) seguem o padrão
`<modulo>.routes.ts` (HTTP) → `<modulo>.service.ts` (regras + banco) → `<modulo>.schemas.ts` (Zod)
e serão registrados em `src/app.ts` sob o prefixo `/api/v1`.

## Padrões da API

**Erros** sempre no mesmo formato:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Alguns campos são inválidos.", "details": [...] } }
```

| Situação                      | Status | `code`                                   |
| ----------------------------- | ------ | ---------------------------------------- |
| Entrada inválida (Zod)        | 400    | `VALIDATION_ERROR`                       |
| JSON malformado               | 400    | `BAD_REQUEST`                            |
| Rota inexistente              | 404    | `ROUTE_NOT_FOUND`                        |
| Regra de negócio (`AppError`) | varia  | definido no service                      |
| Excesso de requisições        | 429    | `RATE_LIMITED`                           |
| Erro inesperado               | 500    | `INTERNAL_ERROR` (sem detalhes internos) |

**Validação:** `parse(schema, request.params | request.query | request.body)` em
`src/shared/validation.ts`. Erros de validação viram 400 automaticamente.

**Logs:** JSON estruturado (pino). Cabeçalhos `authorization`/`cookie` e campos `password`,
`passwordHash` e `token` são ocultados.

## Decisões de modelagem (resumo)

Detalhes nos comentários de `prisma/schema.prisma`.

- **Multiempresa:** todo registro de negócio tem `organizationId`. A empresa ativa virá da
  sessão autenticada (Fase B) — nunca de um valor enviado pelo frontend.
- **IDs:** `cuid()` em texto.
- **Dinheiro:** inteiro em centavos (`basePriceCents`), pois o SQLite não tem DECIMAL real.
- **Status, prioridade e papéis:** texto validado pela aplicação (`src/shared/constants.ts`).
- **Arquivamento:** `archivedAt` em vez de apagar, para preservar o histórico das OS.
- **Exclusões:** relações com `Restrict` — o banco impede apagar algo em uso.
- **Número da OS:** sequência própria de cada empresa (`Organization.workOrderSeq`),
  incrementada na mesma transação que cria a OS. Testado com 20 criações simultâneas.
- **Técnico × Usuário:** `Technician` é o perfil operacional e pode existir sem login;
  quando tiver acesso ao sistema, aponta para um `User` via `userId`.
- **E-mail de usuário:** único dentro de cada empresa (pode ser revisto na Fase B — ver
  pendências no relatório da Fase A).

## Observação sobre `npm audit`

O `npm audit` aponta uma vulnerabilidade (ReDoS) na biblioteca `effect`, usada **somente pela
CLI do Prisma** (ferramenta de desenvolvimento). Ela não faz parte do servidor em execução.
A correção automática sugerida rebaixaria o Prisma para a versão 6; vamos atualizar quando o
Prisma publicar uma versão estável corrigida.
