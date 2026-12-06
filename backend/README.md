# Backend — Gerenciador OS 2.0

API HTTP do Gerenciador OS 2.0. Inclui autenticação, sessões, permissões por plano, camada
administrativa da plataforma e isolamento dos dados de cada empresa.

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

O `db:seed` mostra no terminal o login do usuário demo (`admin@demo.local`) e uma senha
gerada — ou usa a senha que você colocar em `SEED_ADMIN_PASSWORD` no `.env`.

Para inicializar o painel da plataforma, rode `npm run platform:create-admin` depois das
migrations e guarde a senha aleatória exibida. Se precisar recuperar o acesso, use
`npm run platform:reset-admin-password`; o comando troca a senha e encerra as sessões ativas.
Configure `APP_URL` com a URL pública do frontend para montar links de convite.

### Alertas por e-mail ao dono da plataforma

`ALERT_EMAIL` define quem recebe os avisos: empresa ativou o acesso, convite vence em 24 h,
convite venceu sem uso e erro novo no sistema. Os erros também aparecem em
`/plataforma/erros`. O envio usa a API do [Resend](https://resend.com) com `RESEND_API_KEY`.
Sem a chave, o e-mail **não é enviado** e só aparece no log do servidor, o que é o normal em
desenvolvimento. O endereço de teste do Resend (`onboarding@resend.dev`) só entrega para o
e-mail dono da conta Resend; com domínio próprio verificado, ajuste `MAIL_FROM`.
A verificação de convites roda ao subir o servidor e depois a cada hora.

Teste: `curl http://127.0.0.1:3333/health` → `{"status":"ok","database":"ok",...}`

O frontend roda em `http://localhost:6001`, que já é a origem liberada em `CORS_ORIGINS`.

## Comandos

| Comando                                 | O que faz                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`                           | Servidor em modo desenvolvimento (reinicia ao salvar)                            |
| `npm run build`                         | Compila para `dist/`                                                             |
| `npm start`                             | Roda a versão compilada                                                          |
| `npm test`                              | Testes automatizados (usam `prisma/test.db`, recriado a cada execução)           |
| `npm run typecheck`                     | Verificação de tipos                                                             |
| `npm run lint`                          | ESLint                                                                           |
| `npm run format`                        | Formata o código com Prettier                                                    |
| `npm run db:generate`                   | Regenera o Prisma Client (após mudar o `schema.prisma`)                          |
| `npm run db:validate`                   | Valida o `schema.prisma`                                                         |
| `npm run db:migrate`                    | Cria/aplica migration em desenvolvimento (pede um nome para a mudança)           |
| `npm run db:deploy`                     | Aplica migrations existentes sem criar novas                                     |
| `npm run db:seed`                       | Insere a empresa demo (não duplica se já existir)                                |
| `npm run db:studio`                     | Abre o Prisma Studio para ver os dados no navegador                              |
| `npm run db:reset`                      | **Apaga todos os dados locais** e recria o banco (o Prisma pede confirmação)     |
| `npm run platform:create-admin`         | Cria o primeiro administrador da plataforma e mostra uma senha aleatória uma vez |
| `npm run platform:reset-admin-password` | Redefine a senha do administrador e revoga as sessões existentes                 |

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
    modules/auth/          login, logout, /me, senhas e tokens de sessão
    modules/users/         listagem de usuários da empresa
    plugins/auth.ts        cookie, request.auth, requireAuth/requirePermission, checagem de Origin
    shared/                constantes, permissões, paginação e helper de validação
    generated/prisma/      Prisma Client gerado (não commitado)
  tests/                   testes Vitest
```

Módulos de negócio (clientes, técnicos, serviços, OS) seguem o padrão
`<modulo>.routes.ts` (HTTP) → `<modulo>.service.ts` (regras + banco) → `<modulo>.schemas.ts` (Zod)
e serão registrados em `src/app.ts` sob o prefixo `/api/v1`.

## Autenticação

| Rota                       | O que faz                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `POST /api/v1/auth/login`  | `{ email, password }` → dados do usuário, empresa e permissões + cookie de sessão  |
| `POST /api/v1/auth/logout` | Encerra a sessão atual (sempre 204)                                                |
| `GET /api/v1/auth/me`      | Quem está logado (401 se não houver sessão válida)                                 |
| `GET /api/v1/users`        | Usuários **da empresa da sessão** (`?page=&pageSize=&search=`); exige `users:read` |

**Como funciona a sessão**

- Senhas: **Argon2id** (`@node-rs/argon2`), parâmetros mínimos da OWASP (19 MiB, t=2, p=1).
- No login, o servidor cria um token aleatório de 256 bits e envia em cookie `gos_session`
  **httpOnly** (o JavaScript da página não lê), **SameSite=Lax** e **Secure** em produção.
- No banco fica só o **hash SHA-256** do token (tabela `Session`). Quem ler o banco não
  consegue usar as sessões. Logout apaga a linha — a sessão deixa de valer na hora.
- Validade: `SESSION_TTL_HOURS` (padrão 7 dias). Não há refresh token: a sessão é verificada
  no servidor a cada requisição, então não precisa.
- Usuário arquivado perde o acesso imediatamente, mesmo com sessão aberta.
- Login errado sempre responde `401 INVALID_CREDENTIALS` com a mesma mensagem e o mesmo
  tempo de resposta — não revela se o e-mail existe. Limite: `LOGIN_RATE_LIMIT_MAX`
  tentativas por IP a cada 15 minutos.
- **CSRF:** cookie SameSite=Lax + requisições que alteram dados vindas de outra origem
  (cabeçalho `Origin` fora de `CORS_ORIGINS`) são recusadas com 403.
- **Importante em dev:** frontend e API devem usar o mesmo host (`localhost`). Com
  `127.0.0.1` num lado e `localhost` no outro, o navegador trata como sites diferentes e
  não envia o cookie.

**Empresa (tenant) e permissões**

- `request.auth` (preenchido pelo servidor a partir do cookie) traz `userId`,
  `organizationId`, `role` e `permissions`. Rotas de negócio usam **sempre**
  `request.auth.organizationId` — qualquer `organizationId` enviado pelo cliente é ignorado.
- Rotas exigem **permissões**, não papéis: `{ preHandler: requirePermission("customers:write") }`.
- Tabela papel → permissões em `src/shared/permissions.ts` (conjunto inicial, validar com o produto):

| Papel        | Resumo                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------- |
| OWNER, ADMIN | Tudo                                                                                        |
| MANAGER      | Cadastros, OS, equipe e leitura do financeiro; sem usuários/configurações/lançar financeiro |
| TECHNICIAN   | Ler clientes e serviços; ler e atualizar OS (restrição "só as minhas" na Fase D)            |
| FINANCE      | Ler clientes, serviços e OS; financeiro completo                                            |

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
- **E-mail de usuário:** único no sistema todo — o login descobre a empresa pelo e-mail.

## Observação sobre `npm audit`

O `npm audit` aponta uma vulnerabilidade (ReDoS) na biblioteca `effect`, usada **somente pela
CLI do Prisma** (ferramenta de desenvolvimento). Ela não faz parte do servidor em execução.
A correção automática sugerida rebaixaria o Prisma para a versão 6; vamos atualizar quando o
Prisma publicar uma versão estável corrigida.
