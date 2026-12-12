/**
 * Formatação e validação de dados brasileiros usados nos cadastros (CPF, CNPJ, telefone,
 * dinheiro e duração). Tudo aqui é função PURA: não usa React, não acessa a rede e não
 * depende do idioma do navegador — por isso é testado direto em tests/format.test.ts.
 */

/** Remove tudo que não é dígito: "123.456.789-09" -> "12345678909". */
export function onlyDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Verdadeiro quando todos os caracteres são iguais ("11111111111"), caso que passa no cálculo mas é inválido. */
function allSameDigits(digits: string): boolean {
  return /^(\d)\1*$/.test(digits);
}

/**
 * Calcula um dígito verificador (CPF e CNPJ usam a mesma regra de "módulo 11"):
 * soma cada dígito vezes o peso, pega o resto por 11; resto < 2 vira 0, senão 11 - resto.
 */
function checkDigit(digits: string, weights: number[]): number {
  const sum = weights.reduce((acc, weight, i) => acc + Number(digits[i]) * weight, 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** CPF válido: 11 dígitos, não todos iguais e com os dois dígitos verificadores corretos. Aceita máscara. */
export function isValidCpf(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 11 || allSameDigits(digits)) return false;
  const first = checkDigit(digits, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(digits, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return first === Number(digits[9]) && second === Number(digits[10]);
}

/** CNPJ válido: 14 dígitos, não todos iguais e com os dois dígitos verificadores corretos. Aceita máscara. */
export function isValidCnpj(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 14 || allSameDigits(digits)) return false;
  const first = checkDigit(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(digits, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return first === Number(digits[12]) && second === Number(digits[13]);
}

/**
 * Aplica uma máscara progressiva: os separadores só entram quando há dígitos depois deles,
 * para o campo não "pular" enquanto a pessoa digita. `groups` são os tamanhos de cada bloco e
 * `separators[i]` vem antes do bloco i+1.
 */
function applyMask(digits: string, groups: number[], separators: string[]): string {
  let result = "";
  let pos = 0;
  for (let i = 0; i < groups.length && pos < digits.length; i++) {
    if (i > 0) result += separators[i - 1];
    result += digits.slice(pos, pos + groups[i]);
    pos += groups[i];
  }
  return result;
}

/** Máscara de CPF enquanto digita: "12345678909" -> "123.456.789-09" (corta no 11º dígito). */
export function maskCpf(value: string): string {
  return applyMask(onlyDigits(value).slice(0, 11), [3, 3, 3, 2], [".", ".", "-"]);
}

/** Máscara de CNPJ enquanto digita: "12345678000190" -> "12.345.678/0001-90" (corta no 14º dígito). */
export function maskCnpj(value: string): string {
  return applyMask(onlyDigits(value).slice(0, 14), [2, 3, 3, 4, 2], [".", ".", "/", "-"]);
}

/** Máscara conforme o tipo do cliente: empresa usa CNPJ, pessoa usa CPF. */
export function maskDocument(type: "COMPANY" | "PERSON", value: string): string {
  return type === "COMPANY" ? maskCnpj(value) : maskCpf(value);
}

/**
 * Documento para exibição (o servidor guarda só dígitos): 11 dígitos -> CPF, 14 -> CNPJ.
 * Vazio/nulo devolve null (a tela mostra "não informado"); outro tamanho volta sem máscara.
 */
export function formatDocument(value: string | null | undefined): string | null {
  const digits = onlyDigits(value);
  if (!digits) return null;
  if (digits.length === 11) return maskCpf(digits);
  if (digits.length === 14) return maskCnpj(digits);
  return digits;
}

/**
 * Máscara de telefone enquanto digita, com DDD:
 * até 10 dígitos -> fixo "(11) 3333-4444"; 11 dígitos -> celular "(11) 98888-1234".
 */
export function maskPhone(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (!digits) return "";
  if (digits.length <= 2) return `(${digits}`;
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  // Celular (9 dígitos após o DDD) separa 5-4; fixo separa 4-4.
  const split = digits.length === 11 ? 5 : 4;
  if (rest.length <= split) return `(${ddd}) ${rest}`;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

/** Telefone válido para o servidor: DDD + número, 10 (fixo) ou 11 (celular) dígitos. */
export function isValidPhone(value: string): boolean {
  const length = onlyDigits(value).length;
  return length === 10 || length === 11;
}

/** Telefone para exibição. Com 10/11 dígitos formata; fora disso devolve os dígitos como vieram. */
export function formatPhone(value: string | null | undefined): string {
  const digits = onlyDigits(value);
  return isValidPhone(digits) ? maskPhone(digits) : digits;
}

/** Formato simples de e-mail (algo@algo.algo, sem espaços). A confirmação real é o envio. */
export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Centavos -> "R$ 1.234,56".
 * Formatado à mão (e não com Intl.NumberFormat) de propósito: o Intl coloca um espaço NÃO
 * separável (U+00A0) depois de "R$" e o resultado muda conforme a versão do ICU do Node/navegador.
 * Aqui o formato é sempre o mesmo, com espaço comum: "R$ 0,00", "R$ 1.234,56", "-R$ 10,00".
 * Nas tabelas, use white-space: nowrap para o "R$" não quebrar de linha.
 */
export function formatMoney(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centavos = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}R$ ${reais},${centavos}`;
}

/**
 * Texto digitado -> centavos (inteiro). Devolve null se não for um valor válido.
 * Aceita, com ou sem "R$" e espaços:
 * - vírgula como decimal e ponto como milhar: "1.234,56", "1234,5", "10,"  -> 123456, 123450, 1000
 * - só inteiro: "1234", "1.234"                                            -> 123400, 123400
 * - ponto como decimal (teclado do celular): "10.5", "1234.56"            -> 1050, 123456
 * Recusa: vazio, letras, sinal de menos, mais de 2 casas decimais e milhar mal agrupado ("1.23,00").
 */
export function parseMoneyToCents(value: string): number | null {
  const text = value
    .trim()
    .replace(/^R\$\s*/i, "")
    .replace(/\s/g, "");
  if (!text) return null;

  let reais: string;
  let centavos = "";
  // Com vírgula: parte inteira (com ou sem pontos de milhar) + até 2 casas.
  const comma = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{0,2})$/.exec(text);
  // Sem vírgula: inteiro com milhar, inteiro puro ou ponto como decimal.
  const thousands = /^\d{1,3}(?:\.\d{3})+$/.exec(text);
  const plain = /^\d+$/.exec(text);
  const dotDecimal = /^(\d+)\.(\d{1,2})$/.exec(text);
  if (comma) {
    reais = comma[1];
    centavos = comma[2];
  } else if (thousands || plain) {
    reais = text;
  } else if (dotDecimal) {
    reais = dotDecimal[1];
    centavos = dotDecimal[2];
  } else {
    return null;
  }

  const cents = Number(reais.replace(/\./g, "")) * 100 + Number(centavos.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/**
 * O que vem a partir do primeiro separador quando ele é de milhar, e não decimal:
 * ",234.56" (de "1,234.56") ou ",234,567" (de "1,234,567").
 */
const GROUPED_TAIL = /^([.,])\d{3}(?:(?:\1\d{3})+|(?:\1\d{3})*(?!\1)[.,]\d+)$/;

/**
 * Só números e um separador decimal, com no máximo `places` casas depois dele.
 * Cortar não pode trocar um valor por outro sem a pessoa perceber: número colado com sinal
 * de menos ou com milhar em outro formato fica como está, e a validação do campo recusa.
 */
function decimalInput(text: string, separator: RegExp, places: number): string {
  const digits = text.replace(/[^\d.,]/g, "");
  // O menos só fica quando vem antes de um número ("-50", "-R$ 50"); sozinho não entra.
  const clean = /^\s*-\D*\d/.test(text) ? `-${digits}` : digits;
  const at = clean.search(separator);
  if (at < 0 || GROUPED_TAIL.test(clean.slice(at))) return clean;
  const decimals = clean
    .slice(at + 1)
    .replace(/\D/g, "")
    .slice(0, places);
  return clean.slice(0, at + 1) + decimals;
}

/**
 * Filtro do campo de dinheiro enquanto a pessoa digita ou cola: letras e símbolos não entram.
 * Ficam números, ponto e uma vírgula com até 2 casas: "xfg,m" -> ",", "R$ 1.234,567" -> "1.234,56".
 * Quem decide se o valor é válido continua sendo parseMoneyToCents.
 */
export function moneyInput(text: string): string {
  return decimalInput(text, /,/, 2);
}

/** O mesmo para a quantidade dos itens: uma vírgula ou ponto com até 3 casas ("1,5 m" -> "1,5"). */
export function quantityInput(text: string): string {
  return decimalInput(text, /[.,]/, 3);
}

/** Minutos -> texto: 90 -> "1 h 30 min", 180 -> "3 h", 45 -> "45 min", null -> "não informada". */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "não informada";
  const { hours, minutes: rest } = splitDuration(minutes);
  if (hours && rest) return `${hours} h ${rest} min`;
  if (hours) return `${hours} h`;
  return `${rest} min`;
}

/** Minutos -> horas + minutos (para preencher os dois campos do formulário). 90 -> { 1, 30 }. */
export function splitDuration(totalMinutes: number): { hours: number; minutes: number } {
  const total = Math.max(0, Math.round(totalMinutes));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** Maior duração aceita pelo servidor: 7 dias. */
export const MAX_DURATION_MINUTES = 10_080;

export type DurationResult = { ok: true; minutes: number | null } | { ok: false; message: string };

/**
 * Campos "h" e "min" do formulário -> minutos para a API.
 * - os dois vazios (ou 0 h 0 min) -> { ok: true, minutes: null } (duração não informada);
 * - campo vazio conta como 0; só números inteiros; minutos de 0 a 59; total até 7 dias.
 */
export function joinDuration(hours: string | number, minutes: string | number): DurationResult {
  const h = String(hours).trim();
  const m = String(minutes).trim();
  if ((h && !/^\d+$/.test(h)) || (m && !/^\d+$/.test(m))) {
    return { ok: false, message: "Use só números inteiros nas horas e nos minutos." };
  }
  const hourValue = h ? Number(h) : 0;
  const minuteValue = m ? Number(m) : 0;
  if (minuteValue > 59) return { ok: false, message: "Os minutos vão de 0 a 59." };
  const total = hourValue * 60 + minuteValue;
  if (total === 0) return { ok: true, minutes: null };
  if (total > MAX_DURATION_MINUTES) {
    return { ok: false, message: "A duração máxima é de 168 h (7 dias)." };
  }
  return { ok: true, minutes: total };
}
