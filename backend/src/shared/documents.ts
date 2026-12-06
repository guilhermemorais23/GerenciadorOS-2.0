// Validação de documentos brasileiros (CPF e CNPJ) pelos dígitos verificadores.
// O banco guarda SEMPRE só os dígitos; a máscara (pontos, barra, traço) é da tela.

/** Remove tudo que não é dígito ("12.345.678/0001-90" -> "12345678000190"). */
export function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Todos os dígitos iguais (111.111.111-11) passam na conta, mas não são documentos reais. */
function allSameDigits(digits: string): boolean {
  return /^(\d)\1*$/.test(digits);
}

/** CPF: 11 dígitos, os 2 últimos calculados pelos 9 primeiros (pesos decrescentes, módulo 11). */
export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || allSameDigits(cpf)) return false;
  const digits = cpf.split("").map(Number);
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += (digits[i] ?? 0) * (size + 1 - i);
    const check = ((sum * 10) % 11) % 10;
    if (check !== digits[size]) return false;
  }
  return true;
}

/** CNPJ: 14 dígitos, os 2 últimos calculados com os pesos 5..2,9..2 e 6..2,9..2 (módulo 11). */
export function isValidCnpj(value: string): boolean {
  const cnpj = onlyDigits(value);
  if (cnpj.length !== 14 || allSameDigits(cnpj)) return false;
  const digits = cnpj.split("").map(Number);
  for (const size of [12, 13]) {
    let sum = 0;
    let weight = size - 7; // 5 para o 1º dígito, 6 para o 2º
    for (let i = 0; i < size; i++) {
      sum += (digits[i] ?? 0) * weight;
      weight = weight === 2 ? 9 : weight - 1;
    }
    const rest = sum % 11;
    const check = rest < 2 ? 0 : 11 - rest;
    if (check !== digits[size]) return false;
  }
  return true;
}
