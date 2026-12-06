// Fonte única dos valores aceitos para status, prioridade e papéis.
// O banco guarda esses códigos em texto; as validações Zod usam estas listas.
// Os rótulos em português ficam no frontend (mapeamento código -> texto da tela).

export const USER_ROLES = ["OWNER", "ADMIN", "MANAGER", "TECHNICIAN", "FINANCE"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const CUSTOMER_TYPES = ["COMPANY", "PERSON"] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const WORK_ORDER_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const WORK_ORDER_STATUSES = [
  "OPEN",
  "SCHEDULED",
  "IN_PROGRESS",
  "WAITING",
  "COMPLETED",
  "CANCELED",
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];
