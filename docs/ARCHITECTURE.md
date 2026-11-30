# Arquitetura Inicial

> Documento de direção, não representa ainda a arquitetura implementada.

## Decisões provisórias

- Monorepo/repositório único para produto, com frontend e backend organizados.
- API backend como fonte das regras de negócio e validações.
- Frontend administrativo separado da experiência técnica por layout/rotas e autorização, podendo compartilhar componentes e design tokens.
- Banco relacional preferencial para entidades operacionais e relacionamentos; validar com auditoria do sistema existente antes de decidir migração.
- Arquivos e evidências armazenados em serviço de storage, não dependentes do disco efêmero do servidor.
- Configurações e secrets somente por ambiente; nunca commitados.
- Testes para regras críticas, autorização e isolamento de organização.

## Estrutura-alvo (proposta)

```
GerenciadorOS-2.0/
├── frontend/
│   ├── admin/
│   ├── technician/
│   ├── shared/
│   └── README.md
├── backend/
│   ├── src/
│   ├── tests/
│   └── README.md
├── docs/
│   ├── PRODUCT_VISION.md
│   ├── ARCHITECTURE.md
│   ├── MULTI_TENANT.md
│   └── ROADMAP.md
└── README.md
```

A estrutura final poderá ser adaptada para a organização real de frameworks, sem criar separação artificial entre aplicações.

## Requisitos técnicos a validar

- Login, sessão/token, recuperação de acesso
- Autorização server-side
- Tenant/org identificado de forma confiável em cada requisição
- Queries e operações protegidas pelo tenant
- Uploads e downloads com controle de acesso
- Logs de auditoria para ações relevantes
- Rate limits e limites de payload
- Validação de entrada e erros consistentes
- Backup e restauração
- Observabilidade: logs, métricas, health checks

## Antes de implementar

Inspecionar os projetos atuais (frontend e backend), confirmar stack, dependências, scripts, deploy, estrutura de dados e funcionalidades. Registrar decisões de reaproveitamento e mudanças de arquitetura.
