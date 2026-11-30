# Auditoria pré-backend — GerenciadorOS 2.0

Revisão estática do frontend em `main`, realizada em 30/11/2026. O projeto está em fase de protótipo visual com dados mockados. Esta revisão não substitui execução de build, testes ou QA manual.

## Resumo

- **Frontend:** estrutura de rotas e módulos principais está montada.
- **Persistência:** não há integração com API/banco; cadastros e alterações não persistem entre páginas/reloads.
- **Autenticação/tenant:** login, sessão, isolamento de empresas e autorização real ainda não implementados.
- **Interações:** algumas ações e filtros são apenas visuais ou não refletem completamente o estado.
- **Antes do backend:** recomenda-se corrigir bugs de navegação/UX e definir contratos de dados.

## Bugs e inconsistências prioritárias

### P0 — Corrigir antes de iniciar integração

1. **OS detalhe: uso de `Panel` sem props obrigatórias** — `frontend/app/os/[id]/page.tsx` instancia `<Panel>` sem `title`, mas `Panel` em `components/ui.tsx` declara `title: string`. Isso deve gerar erro de TypeScript. Ajustar uso ou tornar componente adequado para cabeçalho opcional.
2. **Fluxo de nova OS não valida campos obrigatórios** — cliente, resumo e serviço exibem asterisco, porém o botão salvar não valida e apenas mostra alert de protótipo.
3. **OS detalhe é hardcoded** — rota dinâmica `/os/[id]` não usa o parâmetro e sempre exibe OS-01482. A agenda navega para URLs com IDs, mas a página continuará mostrando o mesmo registro.
4. **Agenda inconsistente com navegação** — os botões semana anterior/próxima alteram rótulos/dias, mas os eventos são dados fixos e não mudam de semana. Seletor Dia/Semana/Mês muda o botão ativo, sem mudar a visualização real.
5. **Dashboard “Ver todas”/atalhos não navegam** — alguns botões só alteram o título/estado local do dashboard, não levam à página correspondente. A navegação precisa ter comportamento consistente.

### P1 — Corrigir durante a estabilização do frontend

6. **OS: filtro por status e indicadores** — números exibidos nas métricas não derivam da lista filtrada/mock e são inconsistentes entre dashboard e página de OS.
7. **Prioridade padrão divergente** — formulário de nova OS usa “Normal”, enquanto configurações define “Média”. Padronizar enumeração e rótulos.
8. **Cadastro de cliente incompleto** — o tipo Empresa/Pessoa física altera rótulo, mas não aplica máscara/validação de CNPJ/CPF; faltam campos estruturados de endereço (bairro, complemento, CEP) e contato secundário.
9. **Cadastro de técnico incompleto** — não há status, regras de disponibilidade, múltiplas especialidades estruturadas, nem validação de telefone.
10. **Serviços** — duração é texto livre e preço não possui validação de moeda consistente; precisa de formato numérico/decimal.
11. **Equipamentos** — o cadastro/listagem não apresenta um histórico real de manutenção nem relaciona OS de forma persistida.
12. **Contratos** — valores e vigência são exibidos, mas faltam ações de editar/detalhar, anexos, renovação e vínculo operacional com equipamentos/OS.
13. **Financeiro** — totais são calculados no protótipo, mas o período exibido não filtra dados. O status “Atrasado” não deriva de data de vencimento; a data default e o período fixos precisam ser substituídos.
14. **Usuários/permissões** — funções aparecem em cards e formulários, mas não há autorização real, alteração de função, bloqueio, reenvio de convite, revogação ou trilha de auditoria.
15. **Configurações** — salvar é alerta; logo, as alterações não persistem. Upload de logo é placeholder; preferências precisam de armazenamento por empresa.
16. **Relatórios** — período selecionável não recalcula métricas; exportação é placeholder. Definir fontes de dados e fórmulas antes de integrar.
17. **Filtros/ações de tabela** — vários botões de filtro, menus “mais”, ações de linha e exportação ainda não têm comportamento.

### P2 — Produto e UX para fase seguinte

18. **Atendimentos e Mapas** — itens de navegação ainda não possuem módulos dedicados confirmados; definir escopo ou ocultar até estarem disponíveis.
19. **Notificações** — existe botão/ícone no header, sem painel funcional, preferências conectadas ou leitura de alertas.
20. **Busca global** — input do dashboard filtra apenas a tabela “Ordens recentes”; não realiza busca global em módulos.
21. **Acessibilidade** — revisar foco por teclado, labels de inputs, contraste, mensagens de validação, aria-labels em botões de ícone e semântica das tabelas.
22. **Responsividade** — testar cada módulo em 360px, 390px, tablet, laptop e monitor. Tabelas podem precisar de estratégia mobile (cards ou colunas essenciais), além do scroll horizontal.
23. **Feedback de ações** — substituir alert() por mensagens/toasts, estados de carregamento, confirmação e erros inline.
24. **Datas/timezone** — definir padrão de armazenamento (UTC), exibição local e regras para vencimento, SLA e agendamento.

## Preparação de arquitetura antes do backend

### Entidades iniciais
- Tenant/Empresa
- Usuário, Role, Permission e convite
- Cliente e contatos
- Técnico, especialidade e disponibilidade
- Serviço
- Equipamento
- Contrato e itens de cobertura
- Ordem de Serviço, status/histórico, checklist, fotos/anexos, materiais
- Agenda/atendimento
- Transação financeira e categoria
- Notificação
- Configuração do tenant

### Regras transversais obrigatórias
- Cada registro de negócio deve estar vinculado ao tenant/empresa.
- O tenant deve ser obtido da sessão autenticada, nunca confiado de forma direta no payload do cliente.
- Definir enums centralizados para status, prioridades, categorias e tipos de transação.
- Definir IDs, timestamps, soft delete quando necessário, auditoria para ações sensíveis.
- Paginação, busca, ordenação e filtros devem ser feitos com contratos consistentes.
- Validar entrada no frontend e obrigatoriamente no backend.
- Planejar autorização por função e recurso, não somente esconder elementos da UI.

## Ordem recomendada de execução

1. **Estabilização do frontend:** corrigir P0, conectar navegação, padronizar enums, validar formulários e melhorar feedback.
2. **Contrato de dados/API:** documentar endpoints, schemas, enums e regras de negócio.
3. **Fundação backend:** autenticação, tenant, usuário/permissão, configuração da empresa e auditoria.
4. **Cadastros:** clientes, técnicos, serviços, equipamentos e contratos.
5. **OS e agenda:** fluxo principal de atendimento, checklist, fotos, materiais e histórico.
6. **Financeiro e relatórios:** transações ligadas a OS, contas a receber/pagar, métricas reais e exportações.
7. **QA:** build, lint, testes, acessibilidade e testes responsivos.

## Limites desta auditoria

- Análise estática de arquivos disponíveis no branch `main`.
- Não foi executado `npm install`, `npm run build`, `npm run lint` nem teste no browser.
- Dados de telas são demonstrativos e não devem ser tratados como dados reais.
