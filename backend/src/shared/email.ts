/** "  Ana@Empresa.COM " -> "ana@empresa.com". Usado ao gravar e ao buscar e-mails. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
