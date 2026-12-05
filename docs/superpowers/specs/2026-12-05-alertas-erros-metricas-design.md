# Plataforma: alertas por e-mail, painel de erros e métricas — Desenho

Data: 2026-12-05 · Situação: aprovado pelo dono da plataforma (lista de alertas e métricas)

## 1. Intenção

O dono da plataforma manda o link de convite e sai. Ele precisa saber, sem abrir o sistema,
quando a empresa ativou o acesso, quando um convite está para vencer ou venceu, e quando o
sistema teve erro. No painel ele precisa ver os erros e números simples do negócio.

## 2. Alertas por e-mail

Destino: variável `ALERT_EMAIL` (nunca fixo no código). Envio pela API do Resend
(`RESEND_API_KEY`, remetente `MAIL_FROM`). Sem chave configurada, o e-mail é só registrado no
log (desenvolvimento local). Falha de envio nunca quebra a requisição do usuário.

| Evento                           | Quando                                                        |
| -------------------------------- | ------------------------------------------------------------- |
| ✅ Empresa ativou o acesso       | Aceite do convite concluído                                   |
| ⚠️ Convite vence em até 24 horas | Verificação periódica (a cada hora); um aviso por convite     |
| ⏰ Convite venceu sem uso        | Verificação periódica; um aviso por convite                   |
| 🔴 Erro no sistema               | Erro inesperado (500): só no 1º caso de cada grupo ou quando um grupo resolvido volta |

Convites revogados (substituídos por novo link), já usados ou de empresa suspensa não geram
aviso de vencimento. Os campos `expiringAlertSentAt` e `expiredAlertSentAt` do convite evitam
repetir o aviso.

## 3. Painel de erros (`/plataforma/erros`)

Erro inesperado (500) é registrado em `SystemError`, agrupado por "impressão digital"
(método + rota + tipo + mensagem). Cada grupo guarda: rota, método, mensagem, trecho do stack,
empresa da última ocorrência, quantidade, primeira e última vez, e se foi resolvido.
Marcar como resolvido; se o erro voltar, o grupo reabre e gera novo e-mail.
Nada de corpo de requisição, cookie ou senha é gravado.

## 4. Métricas (`/plataforma/metricas`)

- Empresas novas por mês (últimos 6 meses) e distribuição por plano (Básico, Equipe, com Ponto).
- Convites: enviados, aceitos, vencidos sem uso e tempo médio até ativar.
- Uso por empresa: OS criadas no mês e último acesso de qualquer usuário; empresas sem acesso
  há 14 dias ou mais aparecem como "paradas".
- Erros: grupos abertos e ocorrências com última vez nos últimos 7 dias.

## 5. Segurança

Todas as rotas novas são `requirePlatformAdmin`. Métricas só trazem contagens e nomes de
empresa, nunca dados de trabalho (clientes, OS em si). O registro de erro não guarda dados
pessoais além do id da empresa.
