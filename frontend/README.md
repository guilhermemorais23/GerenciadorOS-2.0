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
npm run dev          # http://localhost:6001
```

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
- [ ] Autenticação (Fase B)
- [ ] Busca global (placeholder desabilitado por enquanto)

## Observação importante

Todos os números e listas das telas são **demonstrativos**. Nenhuma tela está conectada à API ainda.
