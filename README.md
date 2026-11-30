# Gerenciador OS 2.0

Produto SaaS de gestão de ordens de serviço (OS), pensado para atender múltiplas empresas a partir de uma base de produto compartilhada, com dados isolados por organização.

## Objetivo
Evoluir a versão atual do Gerenciador OS para um produto comercial reutilizável: experiência administrativa para gestores e experiência mobile-first para técnicos, com configuração por empresa.

## Status
**Fase 1 — Implementação inicial**

O repositório já possui o scaffold do frontend Next.js e a primeira tela administrativa (Dashboard) em desenvolvimento. A aplicação ainda utiliza dados mockados; API, autenticação e multi-tenant ainda não estão conectados.

## Documentação
- [Visão do produto](docs/PRODUCT_VISION.md)
- [Arquitetura inicial](docs/ARCHITECTURE.md)
- [Estratégia multiempresa](docs/MULTI_TENANT.md)
- [Roadmap](docs/ROADMAP.md)
- [Inventário de telas](docs/SCREEN_INVENTORY.md)
- [Direção UX](docs/DESIGN_UX_DIRECTION.md)
- [Frontend e instruções](frontend/README.md)
- [Backend](backend/README.md)

## Princípios
1. Não quebrar nem substituir prematuramente o sistema atualmente entregue.
2. Reutilizar código existente quando sólido e adequado.
3. Segurança e isolamento de dados desde o início.
4. Uma base de código; configurações por empresa, sem forks por cliente.
5. UX distinta para Administrador e Técnico.
6. Entregar em incrementos testáveis.

## Stack inicial do frontend
Next.js App Router, React, TypeScript e Lucide. O backend e a persistência serão definidos após auditoria do sistema original.