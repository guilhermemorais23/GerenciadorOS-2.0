# Como colocar o sistema no ar na Railway

Guia para a **versão de teste**, com o endereço grátis da Railway. Antes do primeiro cliente
real, veja [o que falta para produção](#antes-do-primeiro-cliente-real).

```mermaid
flowchart LR
  N[Navegador ou celular] -->|https, endereço grátis| W[web: telas Next.js]
  W -->|/api, rede interna| A[api: Fastify]
  A --> V[(Volume /data: banco, fotos e PDFs)]
```

Só o serviço `web` tem endereço público. O navegador chama `/api` no mesmo endereço das telas, e o
Next repassa para a API. É isso que faz o login funcionar: o navegador trata dois endereços
`up.railway.app` como sites diferentes e não enviaria o cookie de um para o outro.

## 1. Criar o projeto

1. Entre em [railway.com](https://railway.com) com a sua conta do GitHub.
2. **New Project** → **GitHub Repo** → autorize e escolha este repositório.
3. O projeto precisa de **dois serviços do mesmo repositório**. Crie o segundo com **Create** →
   **GitHub Repo** e renomeie os dois para `api` e `web`. O nome importa: ele vira o endereço interno.

As primeiras publicações podem falhar até o resto estar configurado. É normal.

## 2. Serviço `api`

Em **Settings**:

- **Root Directory:** `/backend` (a Railway encontra o `Dockerfile` sozinha)
- **Healthcheck Path:** `/health`
- **Serverless:** desligado, porque a API tem tarefas de hora em hora
- **Networking:** **não** gere endereço público

Crie um **volume** ligado a este serviço, com o caminho `/data`. Sem ele, banco, fotos e PDFs
somem a cada publicação. Na aba **Backups** do serviço, ligue a cópia diária.

Em **Variables**:

| Variável | Valor |
|---|---|
| `PORT` | `3333` |
| `DATABASE_URL` | `file:/data/app.db` |
| `STORAGE_DIR` | `/data/storage` |
| `TRUST_X_REAL_IP` | `true` |
| `APP_URL` | o endereço do `web`, com `https://` e sem barra no fim (passo 3) |
| `CORS_ORIGINS` | o mesmo valor de `APP_URL` |

`NODE_ENV` e `HOST` já vêm certos na imagem. As migrações do banco rodam sozinhas quando a API inicia.

## 3. Serviço `web`

Em **Settings**:

- **Root Directory:** `/frontend`
- **Networking** → **Generate Domain**, com a porta `3000`. Copie o endereço e use em `APP_URL` e
  `CORS_ORIGINS` do serviço `api`.

Em **Variables**:

| Variável | Valor |
|---|---|
| `PORT` | `3000` |
| `API_INTERNAL_URL` | `http://api.railway.internal:3333` |

`API_INTERNAL_URL` é lida quando a imagem é construída. Se mudar o valor, publique o `web` de novo.

## 4. Criar o seu acesso

Com os dois serviços no ar, instale a [CLI da Railway](https://docs.railway.com/cli) e rode:

```bash
railway login
railway link                 # escolha o projeto e o serviço api
railway ssh
node dist/scripts/create-platform-admin.js
```

O comando pede nome e e-mail e mostra uma senha aleatória **uma vez só**. Guarde num gerenciador de
senhas. Depois entre no endereço do `web` e crie a primeira empresa pelo painel da plataforma.

Se perder a senha: `node dist/scripts/reset-platform-admin.js`.

## 5. Conferir

- [ ] O login funciona e continua valendo depois de atualizar a página.
- [ ] No celular também.
- [ ] Uma foto enviada numa OS continua lá depois de publicar a `api` de novo (**Redeploy**).
- [ ] Errar a senha 11 vezes num aparelho não bloqueia outro que esteja em outra rede (4G, por
      exemplo). Se bloquear, o IP do visitante não está chegando: revise `TRUST_X_REAL_IP`.

## E-mail

Sem `RESEND_API_KEY`, nenhum e-mail sai, só fica um registro no log. **A tela pode mostrar o PDF
como enviado mesmo assim.** O convite de empresa continua funcionando: copie o link no painel da
plataforma e mande você mesmo. Para ligar o e-mail, preencha `RESEND_API_KEY`, `MAIL_FROM` e
`ALERT_EMAIL` **direto no painel da Railway**, nunca no repositório. Para enviar a clientes, o Resend
exige um domínio próprio verificado.

## Bom saber

- A Railway publica de novo a cada mudança na branch escolhida (normalmente a `main`).
- Com volume, a API roda numa cópia só e fica fora do ar por um instante a cada publicação.
- Se uma migração falhar, a API não sobe. O motivo aparece em **Deployments** → **View Logs**.

## Antes do primeiro cliente real

- [ ] Trocar SQLite por Postgres e testar a restauração do backup.
- [ ] Levar fotos e PDFs para S3/R2.
- [ ] Domínio próprio para o sistema e para os e-mails.
- [ ] Gerar uma chave nova do Resend.
