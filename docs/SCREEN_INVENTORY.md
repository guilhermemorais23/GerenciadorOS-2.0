# Inventário de telas — Gerenciador de OS original

> Fonte: estrutura de rotas do frontend original. Este inventário identifica o que existe hoje para orientar a versão SaaS 2.0. É um levantamento de rotas e uma leitura inicial; não representa auditoria completa de cada tela.

## 1. Rotas existentes

### Admin
| Rota | Tela / função | Direção 2.0 |
|---|---|---|
| `/admin` | Dashboard/resumo (`PainelAdmin`) | **Redesenhar** como dashboard executivo, priorizando alertas e ações |
| `/admin/os` | Ordens de serviço e status (`PainelAdmin`) | **Redesenhar** tabela/lista, filtros, busca e ações |
| `/admin/servicos` | Listagem/gestão de OS | **Revisar e consolidar** com módulo OS; evitar duplicidade de caminhos |
| `/admin/servicos/novo` | Criar OS | **Redesenhar** fluxo curto, campos por etapa |
| `/admin/servicos/editar` | Editar OS | **Redesenhar** como edição contextual |
| `/admin/servicos/detalhes` | Detalhe de OS | **Redesenhar** como visão completa, histórico e evidências |
| `/admin/clientes` | Clientes | **Reutilizar lógica**, redesenhar lista e formulário |
| `/admin/clientes/novo` | Cadastro de cliente | **Redesenhar** formulário |
| `/admin/clientes/editar` | Editar cliente | **Redesenhar** formulário |
| `/admin/tecnicos` | Equipe técnica | **Reutilizar lógica**, refazer gestão e status da equipe |
| `/admin/tecnicos/novo` | Novo técnico | **Redesenhar** |
| `/admin/tecnicos/editar` | Editar técnico | **Redesenhar** |
| `/admin/catalogo` | Catálogo | **Revisar escopo**; provável catálogo de serviços/equipamentos |
| `/admin/solicitantes` | Solicitantes | **Revisar**; integrar ao cadastro/OS se fizer sentido |
| `/admin/enderecos` | Endereços | **Revisar**; avaliar endereço por cliente/unidade |
| `/admin/terceiros` | Terceiros | **Revisar**; possível módulo para parceiros/terceirizados |
| `/admin/graficos` | Gráficos/relatórios | **Redesenhar** com métricas úteis e exportação |
| `/admin/mapa` | Mapa | **Revisar**; manter se operação usa localização |
| `/admin/acessos` | Acessos/usuários | **Expandir** para usuários, papéis e permissões por empresa |
| `/admin/ponto` | Controle de ponto | **Revisar MVP**; pode ser módulo opcional |
| `/admin/whatsapp` | Integração/WhatsApp | **Revisar MVP**; deixar integração configurável e não central |
| `/admin/layout` | Layout compartilhado admin | **Redesenhar** navegação e estrutura SaaS |

### Técnico
| Rota | Tela / função | Direção 2.0 |
|---|---|---|
| `/tecnico` | Dashboard/lista de OS do técnico, mapa, ponto, notificações | **Redesenhar mobile-first**, foco nas tarefas do dia |
| `/tecnico/servicos/detalhes` | Detalhe e execução da OS | **Reutilizar regras**, redesenhar para execução em poucos passos |
| `/tecnico/servicos/antes` | Evidências/fotos antes | **Revisar e manter** como etapa de execução |
| `/tecnico/servicos/depois` | Evidências/fotos depois | **Revisar e manter** como etapa de execução |
| `/tecnico/layout` | Layout compartilhado do técnico | **Redesenhar** para navegação mobile simples |

### Outros perfis e acesso
| Rota | Tela / função | Direção 2.0 |
|---|---|---|
| `/login` | Login | **Redesenhar** e adaptar para organização/empresa |
| `/terceiro` | Portal do terceiro | **Avaliar MVP** e definir papel/permissões |
| `/terceiro/pedidos` | Pedidos do terceiro | **Avaliar MVP** |
| `/terceiro/nova` | Criar pedido para serviço | **Avaliar MVP** |
| `/bater-ponto` | Registro de ponto | **Avaliar como módulo** |
| `/bater-ponto/painel` | Painel de ponto | **Avaliar como módulo** |
| `/instalar` | Instalação/onboarding | **Revisar**; transformar em fluxo de configuração ou remover |
| `/instalar/tecnico` | Instalação/onboarding técnico | **Revisar** |
| `/dev` | Tela de desenvolvimento | **Não levar para produção**; remover ou proteger |

## 2. Componentes e lógica que merecem avaliação para reaproveitamento
- `PainelAdmin`: concentra partes do painel e status; mapear o que é lógica de negócio e o que é interface.
- API client e tratamento de sessão: reaproveitar apenas após revisar autenticação, autorização, organização ativa e erros.
- Helpers de status, prioridade, datas, tempo e ações de atendimento: candidatos a reaproveitamento após testes.
- Cache/session de OS e dashboard: revisar invalidação e comportamento entre usuários/empresas.
- Formulários e componentes de avisos/confirmação: candidatos a componentes compartilhados, com redesign visual.
- Upload/fotos, PDF, GPS/mapa, notificações, WhatsApp e ponto: módulos a revisar separadamente para decidir se entram no MVP.

## 3. Ordem sugerida para prototipar o produto novo
1. **Dashboard Admin** — layout, KPIs, gráfico/visão da operação, lista de OS críticas e atalhos.
2. **Ordens de serviço** — listagem, filtros, status e ações.
3. **Detalhe da OS** — timeline, cliente/equipamento, execução, evidências e histórico.
4. **Nova OS** — fluxo de abertura sem formulário gigante.
5. **Clientes** — lista e cadastro/edição.
6. **Técnicos** — equipe, disponibilidade e cadastro/edição.
7. **Home do Técnico (mobile)** — tarefas atribuídas, prioridades e ações.
8. **Execução da OS (mobile)** — iniciar, deslocamento, pausar, checklist, materiais, fotos e concluir.

## 4. Decisões pendentes antes da implementação
- Consolidar as duas áreas de listagem de OS (`/admin/os` e `/admin/servicos`) em uma experiência principal.
- Confirmar se ponto, WhatsApp, mapa, terceiro/portal e catálogo fazem parte do MVP ou são módulos posteriores.
- Definir campos essenciais versus campos configuráveis por organização.
- Validar cada fluxo com dados fictícios e cenários de técnico em celular.
- Só depois do protótipo aprovado, definir stack/estrutura final e migrar funcionalidade em etapas.

## 5. Regra para a migração
Não copiar telas inteiras. **Separar lógica útil de interface antiga**: reaproveitar regras e integrações que estejam corretas, refatorar componentes genéricos e reconstruir layout/UX de acordo com a direção visual 2.0. Nunca transportar dados, tokens, credenciais ou arquivos de ambiente do cliente.
