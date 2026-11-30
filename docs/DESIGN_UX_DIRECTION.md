# Direção Visual e UX — Gerenciador OS 2.0

## Princípios
- Visual de produto SaaS premium, sem exagerar em gradientes ou efeitos.
- Azul como cor de ação/confiança; grafite para áreas administrativas; superfícies claras para leitura.
- Espaçamento, tipografia, estados e componentes consistentes.
- Responsividade real: desktop para gestão, mobile-first para técnico.
- Acessibilidade: contraste, foco visível, labels e controles de toque confortáveis.
- A marca do cliente poderá ser configurada em áreas específicas; não deve mudar arbitrariamente o design system inteiro.

## Conceito Admin
- Navegação lateral compacta, recolhível.
- Header com contexto de empresa, busca, notificações e perfil.
- Dashboard com resumo operacional e gráficos simples.
- Tabelas com filtros, busca, status, paginação e ações claras.
- Ações primárias destacadas; ações perigosas separadas.
- Densidade equilibrada: informação útil sem cards gigantes.

### Dashboard — conteúdo prioritário
1. Indicadores: OS abertas, aguardando, em andamento, atrasadas e concluídas no período.
2. Gráfico de volume/tempo de OS.
3. Distribuição por status.
4. Lista de OS recentes ou prioritárias.
5. Resumo da equipe/ocupação.
6. Atalhos para abrir OS e cadastrar cliente.

## Conceito Técnico
- Mobile-first, pensado para uso com uma mão.
- Tela inicial: agenda/ordens atribuídas e contadores essenciais.
- Cards de OS com número, cliente/local, tipo de serviço, prioridade, horário e status.
- Botões grandes para ações frequentes: iniciar, pausar (se permitido), registrar atividade, adicionar foto e concluir.
- Detalhes divididos em etapas/tabs simples: resumo, checklist, materiais, fotos e histórico.
- Evitar navegação profunda; manter ação principal evidente.
- Estados offline/loading/error devem ser considerados na experiência.

## Paleta de partida (tokens provisórios)
- Primary: azul médio/forte.
- Background admin: grafite muito escuro, com opção light mode futura.
- Surface admin: grafite/ardósia, com contraste claro.
- Técnico: fundo claro, cards brancos, texto grafite.
- Success: verde; Warning: âmbar; Danger: vermelho; Info: azul.
- Tokens exatos (hex), tipografia, tamanhos e componentes serão definidos no protótipo visual e validados antes do código.

## Primeiro conjunto de telas a desenhar
### Admin
- Dashboard
- Lista de OS
- Detalhes da OS
- Abertura/criação de OS
- Clientes
- Técnicos/equipe

### Técnico
- Home / minhas OS
- Detalhes/execução da OS
- Checklist e evidências
- Encerramento do atendimento

## Critérios de aprovação visual
- A pessoa consegue identificar a ação principal em segundos.
- O dashboard mostra situação da operação sem exigir abrir várias páginas.
- Tabelas e cards funcionam em largura de celular.
- Técnico consegue registrar atendimento com poucos passos e sem scroll excessivo.
- Não misturar ações gerenciais com fluxo de execução técnica.
