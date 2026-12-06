# Plano de implementação: camada da plataforma

## Ordem de entrega

1. **Modelo e permissões:** tornar a organização opcional no usuário; adicionar tipo de sessão de plataforma, plano/situação da organização, extras e convites; migrar organizações existentes para `TEAM`/`ACTIVE`; definir funções e permissões efetivas.
2. **Autenticação e segurança:** suportar sessão de plataforma e de empresa, bloquear login e requisições de empresas suspensas, separar guardas das rotas e criar comando seguro para bootstrap do administrador.
3. **API da plataforma:** listagem paginada/buscável e contadores, criação transacional, detalhe/edição permitida, suspensão/reativação, alteração de plano com validação de usuários ativos e emissão de novo convite.
4. **Convites:** consulta pública limitada, token aleatório com apenas hash armazenado, expiração de sete dias, revogação anterior, aceite atômico, senha validada no servidor e sessão aberta após aceite.
5. **Frontend de autenticação e navegação:** sessão discriminada por tipo, destinos e menus por sessão, permissões efetivas e bloqueio de navegação cruzada.
6. **Telas:** lista e contadores, cadastro, detalhe e edição da empresa, cópia do link de convite e aceite do convite; estados de carregamento, erro, vazio e confirmação.
7. **Verificação:** cobrir migração, isolamento, permissões, convites concorrentes/expirados/revogados, suspensão, rebaixamento e fluxos de interface; revisar diff e documentação de configuração.

## Critérios de conclusão

- O administrador da plataforma só acessa dados cadastrais e nunca consegue usar rotas de negócio.
- Cada chamada de negócio verifica o estado da empresa e a interseção de permissões do papel com plano/extras.
- Organizações existentes continuam funcionando no plano `TEAM` após a migração.
- Um convite só pode ser aceito uma vez; credenciais e tokens em texto puro nunca são persistidos.
- A implementação preserva os limites e decisões definidos em `specs/2026-12-01-plataforma-design.md`.
