# Frontend — Gerenciador OS 2.0

## Stack

- Next.js App Router
- React + TypeScript
- Lucide React
- CSS próprio com tokens e breakpoints em `app/globals.css` (Tailwind instalado, mas as telas usam CSS para controle fino)
- ESLint + Prettier

## Rodar localmente

```bash
cd frontend
npm install
cp .env.example .env.local   # URL da API (padrão: http://localhost:3333)
npm run dev                  # http://localhost:6001
```

O sistema exige login: rode também o backend (ver `backend/README.md`).

| Comando             | O que faz                     |
| ------------------- | ----------------------------- |
| `npm run dev`       | Servidor de desenvolvimento   |
| `npm run build`     | Build de produção             |
| `npm start`         | Roda o build (porta 6001)     |
| `npm run typecheck` | Verificação de tipos          |
| `npm run lint`      | ESLint                        |
| `npm run format`    | Formata o código com Prettier |

> A porta 6000 não é usada porque Chrome e Edge a bloqueiam (`ERR_UNSAFE_PORT`).

## Organização

- `app/layout.tsx` aplica o **AppShell** (`components/app-shell.tsx`) a todas as rotas:
  menu lateral, barra superior e botão **Voltar**.
- `lib/navigation.ts` é a **fonte única do menu**: itens, rotas, item ativo (pela URL) e
  destino do botão Voltar. Módulo sem rota aparece como "Em breve".
- `components/ui.tsx` reúne componentes compartilhados (PageHeader, Panel, botões,
  StatusBadge, SearchField, BackLink).
- Navegação interna usa `Link`/`router.push` do Next (sem recarregar a página).

### Login e permissões

- `lib/api.ts`: cliente HTTP central (URL da API em `NEXT_PUBLIC_API_URL`, cookie de sessão,
  timeout e erros padronizados em `ApiError`). Toda chamada à API passa por ele.
- `lib/auth.tsx`: `AuthProvider`/`useAuth()` — sessão vinda de `GET /auth/me`, `login`,
  `logout` e `can(permissão)`.
- `app/login`: tela de login. Sem sessão, qualquer tela redireciona para
  `/login?next=<tela>` e volta para ela depois de entrar.
- Menu mostra só os módulos que o papel pode acessar; abrir pela URL uma tela sem permissão
  mostra "Acesso não permitido". **Isso é conforto de navegação — quem protege os dados é a API.**
- API fora do ar: tela "Servidor indisponível" com botão para tentar de novo.

### Botão Voltar

Aparece automaticamente em todas as telas, exceto no Dashboard. Segue a hierarquia de rotas:

- `/clientes` → Dashboard
- `/clientes/novo`, `/os/123` → tela do módulo (`/clientes`, `/os`)

## Implementado

- [x] Layout global (menu recolhível no desktop, gaveta no celular)
- [x] Item ativo do menu pela rota atual
- [x] Botão Voltar padronizado em todas as telas
- [x] Dashboard, OS (lista, nova, detalhe), Agenda, Clientes, Técnicos, Serviços,
      Equipamentos, Contratos, Financeiro, Relatórios, Usuários, Configurações
- [ ] Dados conectados à API (começa pela Fase C: Clientes, Técnicos e Serviços)
- [x] Login, logout, sessão e menu por permissão (Fase B)
- [ ] Busca global (placeholder desabilitado por enquanto)

## Observação importante

Todos os números e listas das telas são **demonstrativos**. Nenhuma tela está conectada à API ainda.
