# OSmart (Gerenciador OS 2.0)

Sistema (SaaS) para empresas de serviço técnico organizarem **orçamentos, ordens de serviço (OS),
agenda, equipe e recebimentos**. Várias empresas usam a mesma instalação, cada uma vendo só os
próprios dados.

## O que o sistema faz hoje

- **Login e perfis**: dono, administrador, gestor, técnico e financeiro. O que cada um vê é a
  interseção do **papel** com o **plano** da empresa (Básico ou Equipe).
- **Cadastros**: clientes, técnicos (plano Equipe), serviços (catálogo com preço sugerido) e
  usuários com convite por link.
- **Orçamentos** (menu acima da Agenda): lista com busca e situação (Rascunho, Aprovado, Recusado),
  número sequencial por empresa (`ORC-00001`), itens de serviço do catálogo e materiais avulsos,
  quantidade com vírgula (`1,5`), observações e histórico (quem criou, editou, aprovou ou recusou,
  quando e o que mudou).
  - **Aprovar** cria a OS automaticamente, com os itens copiados e fixos. A OS guarda o link do
    orçamento e o orçamento mostra o link da OS. Na aprovação a gestão escolhe o técnico (só no
    plano Equipe) e, se quiser, a data do atendimento.
  - **Recusar** aceita um motivo (opcional). Orçamento aprovado ou recusado não volta para rascunho.
- **Ordens de serviço**: fluxo Aberta → Agendada → Em andamento → Aguardando → Concluída (ou
  Cancelada), reabertura com motivo, aditivo de itens com motivo, relatório de conclusão, fotos,
  assinaturas e PDF da OS (enviado por e-mail).
  - A OS tem **só a data** do atendimento (opcional), sem horário. OS antigas com horário
    continuam aparecendo no dia delas.
  - **Nova OS** direta continua existindo para urgências: nasce aprovada pela gestão e precisa de
    pelo menos 1 item. O caminho normal é Orçamento → Aprovar.
- **Cliente rápido**: no Orçamento e na Nova OS, digitar o nome mostra sugestões; escolher
  preenche o endereço do cadastro (dá para mudar). Funciona com teclado e no celular.
- **Agenda**: lista de OS por dia (visões Dia, Semana e Mês), filtro por técnico e troca de data e
  técnico pelo painel da OS.
- **Financeiro** (só gestão e perfil financeiro; o técnico não vê): **A receber** (OS aprovadas e
  ainda não pagas) e **Recebidos** (pagas), com totais, cliente, OS/orçamento, valor, situação e
  forma de pagamento. A gestão marca como pago ou desfaz.
- **Painel** com números do período, alertas (atrasadas, atendimentos de hoje, OS sem técnico) e
  área da plataforma (empresas, métricas e erros) para o dono do sistema.

### Em breve

- Envio do PDF e avisos por **WhatsApp** (hoje só e-mail).
- Guardar arquivos (fotos, PDFs) em **S3/R2** (hoje vão para o disco do servidor).
- PDF do orçamento e aprovação do orçamento pelo próprio cliente (link).

## Como rodar localmente

São dois processos, cada um no seu terminal (Node.js 22 ou mais novo):

```bash
# Terminal 1 — API (http://127.0.0.1:3333)
cd backend
npm install
cp .env.example .env     # ajuste os valores (veja a tabela abaixo)
npm run db:deploy        # cria/atualiza o banco SQLite aplicando as migrações
npm run db:seed          # dados fictícios + usuário demo (mostra o login e a senha)
npm run dev

# Terminal 2 — Frontend (http://localhost:6001)
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Abra http://localhost:6001 e entre com o usuário que o `db:seed` mostrou no terminal.

### Variáveis de ambiente

Backend (`backend/.env`, modelo em `backend/.env.example`). **Nunca** coloque valores reais
(chaves, senhas) no repositório.

| Variável | Para que serve |
|---|---|
| `NODE_ENV`, `HOST`, `PORT`, `LOG_LEVEL` | Ambiente, endereço e porta da API (padrão 3333) e nível do log |
| `DATABASE_URL` | Caminho do banco SQLite (ex.: `file:./prisma/dev.db`) |
| `CORS_ORIGINS` | Endereços do frontend que podem chamar a API (ex.: `http://localhost:6001`) |
| `APP_URL` | Endereço público do frontend, usado nos links de convite e do PDF |
| `SESSION_TTL_HOURS`, `COOKIE_SECURE` | Duração da sessão e cookie só por HTTPS (produção) |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW`, `LOGIN_RATE_LIMIT_MAX` | Limites de requisições e de tentativas de login |
| `TRUST_X_REAL_IP` | Só na hospedagem: o limite por IP usa o IP do visitante, e não o do proxy |
| `STORAGE_DIR` | Pasta onde ficam fotos e PDFs |
| `SEED_ADMIN_PASSWORD` | Senha do usuário demo criada pelo seed (vazio = senha aleatória mostrada no terminal) |
| `ALERT_EMAIL`, `RESEND_API_KEY`, `MAIL_FROM` | Envio de e-mail. Sem `RESEND_API_KEY` o e-mail não sai: só aparece no log |

Frontend (`frontend/.env.local`, modelo em `frontend/.env.example`):

| Variável | Para que serve |
|---|---|
| `NEXT_PUBLIC_API_URL` | Endereço da API (use `http://localhost:3333`, o mesmo host do frontend, para o cookie de sessão funcionar) |
| `API_INTERNAL_URL` | Só na hospedagem: endereço interno da API, para onde o Next repassa `/api` |

## Colocar no ar

Passo a passo para a Railway: [docs/DEPLOY-RAILWAY.md](docs/DEPLOY-RAILWAY.md).

## Testes e CI

Cada parte tem a mesma bateria que o GitHub roda a cada push e PR
(`.github/workflows/ci.yml`, sem nenhum segredo):

```bash
cd backend   # e depois: cd frontend
npm run format:check   # Prettier
npm run lint           # ESLint
npm test               # Vitest
npm run build
npm run typecheck      # TypeScript
```

- O backend testa com um banco SQLite temporário (`prisma/test.db`, recriado a cada rodada) e um
  e-mail de mentira (nada é enviado de verdade).
- O frontend testa as regras puras das telas (`frontend/tests`).

## Estrutura de pastas

```
backend/                API (Fastify + Prisma + SQLite)
  prisma/               schema.prisma, migrações e seed
  src/modules/          um módulo por assunto: auth, customers, technicians, services,
                        quotes (orçamentos), work-orders (OS e agenda), finance, reports (PDF),
                        attachments, notifications, alerts, platform, settings, users
  src/shared/           permissões, planos, datas, paginação e regras comuns
  tests/                testes da API (Vitest)
frontend/               telas (Next.js, App Router)
  app/                  uma pasta por tela (orcamentos, os, agenda, financeiro, clientes…)
  components/           peças reaproveitadas (cliente rápido, itens, janelas, menu)
  lib/                  chamadas da API e regras puras de cada tela
  tests/                testes das regras (Vitest)
docs/                   visão do produto, arquitetura, multiempresa e roadmap
```

Detalhes: [backend/README.md](backend/README.md) e [frontend/README.md](frontend/README.md).

## Documentação

- [Visão do produto](docs/PRODUCT_VISION.md)
- [Arquitetura](docs/ARCHITECTURE.md)
- [Estratégia multiempresa](docs/MULTI_TENANT.md)
- [Roadmap](docs/ROADMAP.md)
- [Inventário de telas](docs/SCREEN_INVENTORY.md)
- [Direção UX](docs/DESIGN_UX_DIRECTION.md)

## Princípios

1. Segurança e isolamento de dados desde o início: toda consulta filtra pela empresa da sessão.
2. Quem decide permissão é o servidor; a tela só esconde o que o perfil não pode fazer.
3. Uma base de código, configurada por empresa (plano e extras), sem cópias por cliente.
4. Experiência distinta para a gestão (computador) e para o técnico (celular).
5. Entregar em partes pequenas e testadas.

## Stack

- **Frontend:** Next.js 16 (App Router), React, TypeScript, Lucide, CSS próprio com tema escuro e
  claro.
- **Backend:** Node.js, TypeScript, Fastify, Prisma 7, SQLite, Zod, Vitest.
