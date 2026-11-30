# Blueprint — Dashboard Admin 2.0

Este documento transforma a direção de UX em uma especificação prática para a primeira tela a prototipar.

## Objetivo
Em poucos segundos, o responsável deve entender: volume de OS, o que está atrasado/em risco, o que está acontecendo agora e qual ação precisa tomar.

## Estrutura desktop
1. **Sidebar fixa e compactável**
   - Visão geral
   - Ordens de serviço
   - Clientes
   - Equipe técnica
   - Relatórios
   - Configurações da empresa
   - Módulos adicionais ficam agrupados (ex.: mapa, ponto, integrações) quando habilitados
2. **Header**
   - Nome/logo da empresa ou seletor de organização (quando usuário tiver acesso a mais de uma)
   - Busca global
   - Notificações
   - Perfil/conta
3. **Área principal**
   - Título “Visão geral” e período/filtragem simples
   - KPIs em cards de tamanho moderado
   - Gráfico de andamento/volume
   - Lista de OS que exigem atenção
   - Resumo da equipe
   - Atalhos para ações comuns

## Wireframe textual
```
┌ Sidebar ──────────┐ ┌ Header: Empresa | Busca | Avisos | Perfil ─────────────┐
│ Visão geral       │ │                                                    │
│ Ordens de serviço │ │  Visão geral                      [Período] [ + OS ] │
│ Clientes          │ │                                                    │
│ Equipe           │ │  [Total] [Abertas] [Em atendimento] [Atrasadas]    │
│ Relatórios        │ │                                                    │
│ Configurações    │ │  [ Gráfico de OS / tendência ] [ Resumo equipe ]    │
│                  │ │                                                    │
│                  │ │  [ OS que precisam de atenção / tabela ]            │
│                  │ │  [ Atividade recente ]                               │
└──────────────────┘ └──────────────────────────────────────────────────────┘
```

## Cards KPI
Use 4 cards, sem exagerar no tamanho:
- Total de OS no período
- Abertas / aguardando
- Em atendimento
- Atrasadas ou em risco (card com destaque de alerta apenas quando houver)

Cards devem ser clicáveis e levar para OS filtradas. Não usar gráficos decorativos sem decisão associada.

## Conteúdo do gráfico
- Padrão: OS criadas versus concluídas ao longo do período
- Alternativa: distribuição por status, se os dados disponíveis forem mais úteis
- Tooltip com números; período claramente indicado; sem ocupar metade da tela.

## Lista “Precisa de atenção”
Priorizar situações acionáveis:
- OS atrasada ou com prazo vencido
- OS sem técnico atribuído
- OS pausada há muito tempo
- OS aguardando revisão/validação
Cada item deve mostrar número, cliente, status, responsável e tempo/indicador de atraso. Clique abre a OS.

## Resumo da equipe
- Técnicos ativos/em atendimento
- Técnicos disponíveis, se o sistema conseguir determinar com confiança
- OS por técnico ou carga de trabalho
- Não exibir “disponível” baseado em suposição; usar estados definidos pelo sistema.

## Atalhos
- Abrir nova OS
- Cadastrar cliente
- Cadastrar técnico
- Ver todas as OS

## Responsividade
- Desktop: sidebar + dashboard com grids de 4 KPIs; gráficos e listas em duas colunas.
- Tablet: sidebar reduzida ou navegação recolhida; KPIs em 2 colunas.
- Mobile: sidebar vira menu; KPIs em 2 colunas ou cards compactos; listas viram cartões; prioridade para “Precisa de atenção” e botão de nova OS. Evitar cards gigantes e scroll horizontal.

## Design direction
- Visual SaaS premium e limpo.
- Base grafite/azul, superfícies discretas, branco e cinzas para legibilidade.
- Azul é a cor de ação/seleção; alertas usam cores semânticas.
- Sombras sutis, bordas leves, radius consistente; não empilhar gradientes.
- Hierarquia forte: título > KPI > seção > linhas de lista.
- Estado vazio com mensagem útil e CTA (ex.: “Nenhuma OS precisa de atenção agora”).

## Fora da primeira versão do dashboard
- Widgets customizáveis pelo usuário
- Múltiplos gráficos simultâneos
- Configuração complexa de layout
- Animações excessivas
- Dados fictícios apresentados como reais

## Critério de aceite
- Usuário identifica situação da operação sem percorrer várias páginas.
- Consegue acessar OS problemática em 1 clique.
- Consegue abrir OS em 1 clique.
- Layout não fica enorme em desktop nem prejudica celular.
- Sem informação fictícia; todos indicadores têm definição clara e fonte de dados.
