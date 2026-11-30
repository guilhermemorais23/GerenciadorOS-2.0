# Estratégia Multiempresa (Multi-tenant)

## Objetivo

Atender diversas empresas usando a mesma aplicação e infraestrutura de código, mantendo seus dados e acessos segregados.

## Conceito

- Uma organização/empresa (tenant) é a unidade de isolamento.
- Usuários podem pertencer a uma ou mais organizações somente se o produto suportar explicitamente esse cenário.
- A organização ativa deve ser validada no servidor e vinculada à identidade e permissões do usuário.
- Não confiar em um tenant_id enviado livremente pelo frontend para autorizar acesso.

## Entidades conceituais

- Organization / Empresa
- Membership / vínculo usuário-empresa
- User
- Role / função
- Permission
- Customer / Cliente
- Technician / Técnico
- WorkOrder / Ordem de Serviço
- Asset / Equipamento (quando aplicável)
- ServiceCatalog / catálogo
- Attachment / evidência
- OrganizationSettings / configurações

## Regras essenciais de segurança

1. Todas as entidades operacionais devem pertencer a uma organização, direta ou por relacionamento validado.
2. Toda leitura, alteração, exclusão e exportação deve aplicar o contexto da organização.
3. APIs devem negar acesso quando organização ou vínculo não forem válidos.
4. IDs não podem permitir acesso cruzado entre empresas (IDOR).
5. Storage deve segregar arquivos e validar autorização de cada acesso.
6. Relatórios, notificações e tarefas background devem carregar contexto de organização.
7. Testes automatizados devem provar que um tenant não consegue acessar dados de outro.

## Configurações por empresa (proposta)

- Dados da empresa, logo e informações de contato
- Usuários, funções e permissões
- Técnicos e equipes
- Catálogo de serviços
- Campos adicionais (custom fields, com limites)
- Etapas/status de OS (configuração com regras seguras)
- Notificações
- Preferências de PDF/relatório
- Unidades/filiais (se necessário)
- Preferências de idioma e fuso horário

## Implementação gradual

Multi-tenant não será adicionado apenas como campo na tabela. A modelagem, autorização, consultas, arquivos, notificações e testes devem ser revisados de ponta a ponta. O desenho definitivo depende da inspeção da base existente.
