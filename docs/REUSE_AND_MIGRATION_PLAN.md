# Plano de Reaproveitamento e Migração

## Objetivo
Aproveitar o Gerenciador OS atual como referência funcional, evoluindo o produto comercial sem comprometer a versão entregue ao cliente.

## Repositórios de origem
- Frontend: `guilhermemorais23/Frontend-GerenciadorOS`
- Backend: `guilhermemorais23/Backend-GerenciadorOS`

> O conteúdo dos repositórios de origem não deve ser alterado por este projeto durante a fase de análise.

## Estratégia de reaproveitamento

### Frontend
**Reaproveitar após avaliação**
- Regras e interações que já funcionam.
- Integrações com API e tratamento de dados, após revisão.
- Componentes úteis que possam ser desacoplados da identidade do cliente.
- Fluxos de cadastro, OS, clientes e técnicos como referência de comportamento.

**Redesenhar ou refatorar**
- Layout, navegação e responsividade.
- Dashboard e cards indicadores.
- Experiência mobile para técnicos.
- Componentes acoplados a branding ou regras exclusivas de um cliente.
- Organização das rotas e componentes, se a análise mostrar que facilita manutenção.

### Backend
**Reaproveitar após avaliação**
- Serviços e regras de negócio validados.
- Endpoints e integrações que sejam genéricos.
- Geração de relatórios/PDF e armazenamento de anexos, após revisão de segurança.

**Revisar antes de reutilizar**
- Autenticação e autorização.
- CORS, limites de payload e validação de entradas.
- Acesso a dados e queries.
- Uploads e permissões de anexos.
- Notificações, tarefas em segundo plano e logs.
- Dependências e configuração de ambiente.

**Construir/adaptar para o SaaS**
- Organização/empresa (tenant).
- Vínculos de usuário à empresa e funções.
- Contexto de tenant aplicado server-side em todas as operações.
- Isolamento e testes de acesso entre empresas.
- Configurações por empresa sem forks do código.

## Regra de segurança
Não copiar arquivos de ambiente com credenciais, tokens, chaves, URLs privadas ou dados reais do cliente. Utilizar somente exemplos de configuração sem secrets. Não transferir dados reais de clientes para a versão de produto.

## Fases de migração

1. Inventário detalhado de páginas, rotas, componentes, APIs e fluxos.
2. Mapear dependências e identificar código com branding/cliente específico.
3. Criar matriz: reaproveitar, refatorar, redesenhar, substituir ou remover.
4. Definir arquitetura e padrões de frontend/backend.
5. Implementar fundação e autenticação/tenant antes de migrar funcionalidades sensíveis.
6. Migrar funcionalidade por funcionalidade, com testes e revisão.
7. Validar com dados fictícios e cenários de isolamento.

## Matriz de decisão

| Área | Decisão inicial | Observação |
|---|---|---|
| Login/autenticação | Revisar/refatorar | Não transportar sem revisão de segurança |
| Dashboard Admin | Redesenhar | Nova experiência gerencial |
| Técnico mobile | Redesenhar | Mobile-first, orientado a tarefa |
| Ordens de serviço | Reaproveitar regras; redesenhar UI | Fluxo atual precisa ser inventariado |
| Clientes | Reaproveitar após tenantização | Dados sempre isolados |
| Técnicos/equipe | Reaproveitar após tenantização | Permissões e vínculo por empresa |
| PDFs/relatórios | Reaproveitar após revisão | Branding e dados configuráveis |
| Upload/anexos | Revisar | Segurança e acesso por organização |
| Branding cliente atual | Substituir por configuração | Não hardcode marca do cliente |
| Notificações | Revisar e adaptar | Configuração por empresa |
| Banco de dados | Planejar | Não copiar dados reais |

## Critério para começar a implementação
A migração só começa quando tivermos inventário suficiente para entender o fluxo principal e um mapa de dependências. O objetivo é evitar cópia cega do projeto ou reconstrução desnecessária.
