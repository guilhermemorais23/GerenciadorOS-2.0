# Plataforma: painel do dono, empresas, convites e planos — Desenho

Data: 2026-12-01 · Situação: aguardando aprovação

## 1. Intenção (o porquê)

O Gerenciador OS 2.0 vai ser vendido para vários tipos de cliente, **por partes**. O dono do
sistema precisa de um lugar próprio para cadastrar as empresas que assinam, liberar o que
cada uma contratou e suspender quem deixar de pagar — sem enxergar os dados de trabalho dessas
empresas.

Esta etapa cria essa "camada da plataforma". Ela vem antes dos cadastros reais (clientes,
técnicos, serviços) porque muda a forma como empresas e usuários entram no sistema, e porque
todas as telas seguintes precisam nascer obedecendo ao plano de cada empresa.

## 2. Quem usa

| Quem                           | O que é                                            | O que faz nesta etapa                                                         |
| ------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Dono da plataforma**         | Você. Usuário sem empresa.                         | Cria empresas, gera link de convite, define plano e extras, suspende/reativa. |
| **Dono da empresa**            | Quem assinou (técnico sozinho ou líder de equipe). | Recebe o link, define a senha, entra no sistema da empresa.                   |
| **Demais usuários da empresa** | Técnicos, gestores…                                | Nada novo nesta etapa (convidar equipe é da Fase C).                          |

## 3. Planos e extras

| Plano      | Para quem                    | Inclui                                                                                                               | Usuários                  |
| ---------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| **Básico** | Técnico que trabalha sozinho | **Campo** (OS, agenda, clientes, serviços, equipamentos, contratos, relatórios) + **Financeiro** + dashboard simples | 1                         |
| **Equipe** | Líder com técnicos           | Tudo do Básico + **Equipe** (técnicos, usuários, distribuir OS) + dashboard com painel da equipe                     | sem limite (por enquanto) |

**Extras** (ligados por empresa, independentes do plano):

| Extra     | Nesta etapa                                                                                                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ponto** | Só o "interruptor" (liga/desliga e aparece no menu como "Em breve" quando ligado). O módulo de ponto em si — batidas com coordenadas, aviso de "sem GPS" ao administrador — é um projeto próprio, depois. |

Planos e extras ficam **definidos no código** (`shared/plans.ts`). Tela para criar planos novos:
fora do escopo.

### Como plano e papel se combinam

O que uma pessoa pode fazer = **o que o papel dela permite** ∩ **o que o plano/extras da empresa
incluem**. Cada permissão pertence a uma "função" (feature):

| Função       | Permissões                                        | Vem de          |
| ------------ | ------------------------------------------------- | --------------- |
| `FIELD`      | customers:\*, services:\*, work-orders:read/write | Básico e Equipe |
| `FINANCE`    | finance:\*                                        | Básico e Equipe |
| `TEAM`       | users:\*, technicians:\*, work-orders:assign      | Equipe          |
| `TIME_CLOCK` | time-clock:\* (reservada)                         | Extra Ponto     |
| (sempre)     | settings:manage                                   | todos           |

Exemplo: o dono de uma empresa no plano Básico tem papel OWNER (tudo), mas não vê
Usuários nem Técnicos, porque o plano não inclui `TEAM`.

A mesma regra vale no **menu** (frontend) e nas **rotas da API** (backend). A API é quem garante.

## 4. Fluxos

### 4.1 Criar empresa e convidar o dono

1. Dono da plataforma abre **Plataforma → Nova empresa** e informa: nome da empresa, nome e
   e-mail do responsável, plano e extras.
2. O sistema cria a empresa (situação **Ativa**), cria o usuário dono (papel OWNER, **sem senha**)
   e gera um **convite**.
3. A tela mostra o **link do convite com botão "Copiar"**. O dono da plataforma manda por
   WhatsApp/e-mail. O link aparece só nesse momento (no banco fica apenas o hash do token).
4. E-mail já usado por qualquer usuário do sistema → erro claro, nada é criado.

### 4.2 Aceitar o convite

1. A pessoa abre `/convite/<token>`. A tela mostra o nome da empresa e o e-mail convidado.
2. Ela confirma o nome e define a senha (mínimo 8 caracteres, com confirmação).
3. O convite é marcado como usado, a senha é gravada e a pessoa **já entra logada** no sistema
   da empresa.
4. Link expirado (7 dias), já usado, revogado ou inexistente → mensagem "Convite inválido ou
   expirado. Peça um novo link a quem te convidou." (mesma mensagem para todos os casos).

### 4.3 Gerar novo link

No detalhe da empresa, "Gerar novo convite" — só enquanto o dono ainda não definiu senha.
Invalida o convite anterior e mostra o novo link.

### 4.4 Alterar plano/extras

No detalhe da empresa. Vale na hora para todos os usuários da empresa (a próxima requisição já
respeita). **Rebaixar de Equipe para Básico** é recusado se a empresa tiver mais de 1 usuário
ativo, com a mensagem dizendo quantos há.

### 4.5 Suspender / reativar

Empresa **suspensa**: ninguém dela consegue entrar ("O acesso desta empresa está suspenso. Fale
com o suporte.") e sessões abertas param de valer na próxima requisição. Os dados continuam
guardados. Reativar devolve o acesso.

### 4.6 Login

Mesma tela de login para todos. Depois de entrar:

- dono da plataforma → `/plataforma`;
- usuário de empresa → telas da empresa (como hoje).

Dono da plataforma abrindo uma tela de empresa → vai para `/plataforma`.
Usuário de empresa abrindo `/plataforma` → "Acesso não permitido".

## 5. O que o painel da plataforma mostra

**Lista de empresas** (`/plataforma`): nome, responsável (nome e e-mail), plano, extras,
situação (**Convite pendente** / **Ativa** / **Suspensa**), nº de usuários ativos, data de
cadastro. Busca por nome/e-mail, paginação.

"Convite pendente" não é um estado guardado: é "empresa ativa cujo dono ainda não definiu senha".

**Detalhe da empresa** (`/plataforma/empresas/<id>`): os mesmos dados + editar nome, plano,
extras, suspender/reativar, gerar novo convite.

**O dono da plataforma nunca vê** OS, clientes, financeiro ou qualquer dado de trabalho das
empresas — só os dados cadastrais acima. (Proteção dos clientes / LGPD.)

## 6. Mudanças técnicas

### Banco (Prisma)

- `User.organizationId` passa a ser **opcional**. Novo papel `PLATFORM_ADMIN`.
  Regra: `PLATFORM_ADMIN` ⇔ sem empresa. Garantida no código (services) e coberta por testes.
- `Organization`: + `plan` (`BASIC` | `TEAM`), + `status` (`ACTIVE` | `SUSPENDED`).
  Empresas já existentes migram como `TEAM` / `ACTIVE` (não quebra a demo).
- Nova tabela `OrganizationAddon` (empresa, extra, data em que foi ligado), única por par.
- Nova tabela `Invitation`: hash do token, e-mail, empresa, papel, expira em, usado em,
  revogado em, criado por. Genérica para reaproveitar quando a empresa convidar a equipe (Fase C).

### API

Sessão (`request.auth`) passa a ter dois tipos: **de empresa** (com `organizationId`, plano,
extras, permissões efetivas) e **da plataforma**. Guardas:

- `requirePermission(p)` — só sessões de empresa, com a permissão efetiva (papel ∩ plano).
- `requirePlatformAdmin()` — só sessão da plataforma.

| Rota                                                  | Quem                                              |
| ----------------------------------------------------- | ------------------------------------------------- |
| `GET/POST /api/v1/platform/organizations`             | plataforma                                        |
| `GET/PATCH /api/v1/platform/organizations/:id`        | plataforma                                        |
| `POST /api/v1/platform/organizations/:id/invitations` | plataforma                                        |
| `GET /api/v1/invitations/:token`                      | público (limite de requisições)                   |
| `POST /api/v1/invitations/:token/accept`              | público (limite de requisições)                   |
| `GET /api/v1/auth/me`                                 | passa a informar o tipo de sessão, plano e extras |

Link do convite montado com nova variável `APP_URL` (padrão `http://localhost:6001`).

Login e sessão recusam empresa suspensa.

Primeiro dono da plataforma: comando `npm run platform:create-admin` (pede e-mail e nome,
gera senha aleatória mostrada uma vez). Nada de senha fixa no código.

### Frontend

- `AuthProvider` conhece o tipo de sessão; `can()` usa as permissões efetivas.
- `AppShell` com dois menus: o da empresa (como hoje, filtrado por plano) e o da plataforma
  (Empresas). Mesma identidade visual.
- Telas novas: `/plataforma`, `/plataforma/empresas/nova`, `/plataforma/empresas/[id]`,
  `/convite/[token]`.
- Dashboard: painel "Equipe hoje" só aparece com a função `TEAM`.
- Comentários em português explicando o que é feito, como em todo o projeto.

## 7. Objetivos, não-objetivos e o que seria fracasso

**Objetivos:** cadastrar empresa → mandar link → dono entra; plano e extras mudando o que a
empresa vê e pode fazer (tela e API); suspender bloqueando o acesso; dono da plataforma separado
dos dados das empresas.

**Fora desta etapa:** pagamento/cobrança automática; envio automático de e-mail; módulo de ponto
em si; empresa convidando a própria equipe (Fase C); tela para criar planos; métricas de uso da
plataforma; "entrar como" uma empresa (impersonação); histórico/auditoria das ações da plataforma
(fica nos logs por enquanto).

**Seria fracasso, mesmo funcionando:** dono da plataforma conseguir ver dados de trabalho de uma
empresa; empresa suspensa continuar acessando; link de convite reutilizável ou adivinhável;
plano Básico conseguindo usar funções de Equipe pela API; quebrar o login e os testes que já
existem.

## 8. Formas de construir consideradas

| Opção                                                        | Resumo                                                                                                                                                                 | Decisão                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **A. Mesmo cadastro de usuários, tipo especial sem empresa** | Reaproveita login/sessão já testados; e-mail único garantido pelo banco. Custo: código precisa separar sessão de empresa x plataforma (resolvido com guardas tipados). | **Escolhida pelo dono do projeto** |
| B. Cadastro separado de administradores                      | Separação máxima, mas duplica login/sessão e a unicidade de e-mail passa a depender do código.                                                                         | Descartada                         |
| C. "Empresa da plataforma"                                   | Mais rápido, mas mistura o dono com clientes e embaralha a fronteira de dados.                                                                                         | Descartada                         |

Planos/extras: guardados por empresa, combinados com o papel (única forma coerente encontrada).

## 9. Decisões tomadas pelo desenvolvedor (para revisão)

1. Equipamentos, Contratos e Relatórios entram na função **Campo** (Básico e Equipe).
2. Plano Equipe sem limite de usuários por enquanto.
3. Convite expira em **7 dias**; novo convite invalida o anterior.
4. Rebaixar Equipe → Básico é recusado com mais de 1 usuário ativo.
5. "Convite pendente" é calculado (dono sem senha), não guardado.
6. Extra Ponto ligado aparece no menu como "Em breve" até o módulo existir.
7. Regra "PLATFORM_ADMIN ⇔ sem empresa" garantida no código + testes (o SQLite/Prisma não
   mantém essa regra no banco de forma confiável entre migrations).
8. Primeiro dono da plataforma criado por comando de terminal.
9. Nesta etapa só o **nome da empresa**, plano, extras e situação são editáveis; trocar o e-mail do responsável fica para depois.
10. Convite de empresa **suspensa** não pode ser aceito (mesma mensagem de convite inválido).
11. A "página inicial" do dono da plataforma é a lista de empresas, com contadores simples no topo (total, ativas, suspensas, convites pendentes). Métricas de uso/receita ficam para depois.

## 10. Deixado para quem constrói

Nomes de arquivos/funções internas, layout exato das telas novas (dentro da identidade atual),
textos de mensagens não citados acima, limites exatos de requisição das rotas públicas.
