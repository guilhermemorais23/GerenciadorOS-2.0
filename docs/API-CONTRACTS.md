# Contratos iniciais da API — Gerenciador OS 2.0

> Documento de trabalho. Os contratos abaixo são uma base para implementação e devem ser refinados antes de conectar todas as telas.

## Convenções
- Prefixo da API: `/api/v1`
- JSON em requests/responses.
- IDs: strings opacas (CUID/UUID).
- Datas: ISO 8601 com timezone; persistência em UTC.
- Valores monetários: decimal, nunca float para cálculos financeiros.
- Paginação: `page` (1-based), `pageSize` (limitado), `total`.
- Erros: `{ code, message, details? }`.
- Tenant: inferido da sessão autenticada; não aceitar tenant arbitrário para autorizar operações.

## Enums iniciais

### WorkOrderStatus
- `OPEN` — aberta/triagem
- `SCHEDULED` — agendada
- `WAITING` — aguardando
- `IN_PROGRESS` — em andamento
- `COMPLETED` — concluída
- `OVERDUE` — atrasada (idealmente derivado de prazo, não um estado manual)
- `CANCELED` — cancelada

### WorkOrderPriority
- `LOW` — baixa
- `MEDIUM` — média
- `HIGH` — alta
- `URGENT` — urgente

## Endpoints previstos

### Autenticação
- `POST /auth/login`
- `POST /auth/logout`
- `POST /auth/refresh`
- `GET /auth/me`

### Empresa
- `GET|PATCH /settings/company`

### Busca da barra do topo
- `GET /search?q=` (usuário de empresa)
- `GET /platform/search?q=` (dono da plataforma: empresas e erros do sistema)

### Cadastros
- `GET|POST /customers`
- `GET|PATCH|DELETE /customers/:id`
- `GET|POST /technicians`
- `GET|PATCH|DELETE /technicians/:id`
- `GET /technicians/:id/access` (permissão `users:manage`, plano Equipe): `{ status: NONE|PENDING|EXPIRED|ACTIVE|REMOVED, email, expiresAt, lastLoginAt }`
- `POST /technicians/:id/access/invite` body `{ email }` -> 201 `{ access, invitationUrl, emailSent }` (o link só aparece aqui; limite de 20 por 15 min). Erros: 404 `TECHNICIAN_NOT_FOUND`, 409 `TECHNICIAN_ARCHIVED`, `ACCESS_ALREADY_ACTIVE`, `EMAIL_ALREADY_USED`, 400 de validação em `email`
- `DELETE /technicians/:id/access` -> `access` (arquiva a conta, derruba sessões e cancela convites; idempotente). Arquivar o técnico faz o mesmo corte; desarquivar não devolve o acesso
- `GET /invitations/:token` agora devolve também `role` (OWNER | TECHNICIAN); `ownerName` é o nome da conta convidada
- `GET|POST /services`
- `GET|PATCH|DELETE /services/:id`

### Ordens de Serviço
- `GET|POST /work-orders`
- `GET|PATCH /work-orders/:id`
- `POST /work-orders/:id/status`
- `POST /work-orders/:id/assign`
- `POST /work-orders/:id/attachments`
- `GET /work-orders/:id/history`

### Agenda
- `GET /schedule?from=&to=&technicianId=`
- `POST /schedule`
- `PATCH /schedule/:id`

## Listagens
Filtros, busca e paginação devem ser consistentes:
- `search` — texto de busca
- `page` — página atual
- `pageSize` — quantidade por página
- `sortBy` / `sortOrder` — ordenação permitida e validada

## Resposta de listagem
```json
{
  "data": [],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 0,
    "totalPages": 0
  }
}
```

### O que o técnico (convite do plano Equipe) pode ver
- Permissões do técnico: `equipment:read` (só os das OS dele), `work-orders:read` e `work-orders:write` (só as OS dele). Ele NÃO tem mais `customers:read`, `technicians:read` nem `services:read`: `GET /customers`, `/technicians`, `/services` (e `/:id`) respondem 403 `FORBIDDEN`, e a busca do topo não devolve clientes nem serviços para ele. Nome e contato do cliente e o serviço da OS continuam vindo dentro da própria OS. Gestão e financeiro mantêm o acesso.
- PDF da OS: `GET /work-orders/:id/reports/:reportId/pdf`, `GET /work-orders/:id/reports/deliveries` e `GET /work-orders/:id/reports/deliveries/:deliveryId` respondem 403 `FORBIDDEN` ("O PDF da OS fica com a gestão.") para o técnico, porque o PDF mostra forma e situação do pagamento. `GET /work-orders/:id/reports` (situação, sem o arquivo) e "gerar de novo" (`POST /work-orders/:id/reports`) continuam liberados.
- `GET /work-orders/:id` traz `permissions.canDownloadReport` (false para o técnico); a tela usa esse campo para trocar o botão de baixar e o histórico de envios pelo aviso "PDF pronto. A gestão envia ao cliente."

## Regras críticas
1. Autenticar antes de acessar dados de negócio.
2. Obter organização da sessão e validar membership no servidor.
3. Verificar tenant de cliente/técnico/serviço relacionado ao criar ou atualizar uma OS.
4. Não permitir IDs de outra empresa em relações.
5. Registrar auditoria para alterações sensíveis.
6. Não remover entidades com histórico operacional sem política de arquivamento/soft delete.
7. A API deve validar todos os campos, mesmo que o frontend também valide.

## Estado atual
Somente a fundação do servidor e os modelos iniciais estão sendo montados. Os endpoints acima são planejados, não implementados.