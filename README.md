# Gerenciador OS 2.0

Produto SaaS de gestão de ordens de serviço (OS), pensado para atender múltiplas empresas a partir de uma base de produto compartilhada, com dados isolados por organização.

## Objetivo

Evoluir a versão atual do Gerenciador OS para um produto comercial reutilizável: uma experiência administrativa para gestores e uma experiência mobile-first para técnicos, com configuração por empresa.

## Status

**Fase 0 — Fundação e planejamento**

Este repositório está sendo preparado antes da implementação. A versão atual do sistema permanece separada e não será alterada por este projeto.

## Documentação

- [Visão do produto](docs/PRODUCT_VISION.md)
- [Arquitetura inicial](docs/ARCHITECTURE.md)
- [Estratégia multiempresa](docs/MULTI_TENANT.md)
- [Roadmap](docs/ROADMAP.md)
- [Frontend](frontend/README.md)
- [Backend](backend/README.md)

## Princípios

1. Não quebrar nem substituir prematuramente o sistema atualmente entregue.
2. Reutilizar código existente quando ele for sólido e adequado.
3. Planejar segurança e isolamento de dados desde o início.
4. Uma base de código; configurações por empresa, sem forks por cliente.
5. UX distinta para Administrador e Técnico.
6. Entregar em incrementos testáveis.

## Stack

A stack definitiva será decidida após a avaliação do código existente. Não assumir migrações de tecnologia sem análise e justificativa.

## Desenvolvimento

O setup de desenvolvimento será documentado quando a estrutura de aplicação for definida e implementada.
