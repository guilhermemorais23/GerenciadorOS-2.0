/**
 * Contato comercial usado na landing page (/conheca).
 * WHATSAPP_NUMBER: só números, com 55 + DDD (ex.: "5585999998888"). Vazio = o formulário
 * mostra o texto pronto para copiar, em vez de abrir o WhatsApp.
 */
export const WHATSAPP_NUMBER = "5511945249105";

export type PedidoTeste = {
  nome: string;
  empresa: string;
  plano: "Básico" | "Equipe" | "Ainda não sei";
  tecnicos: string;
};

/** Monta a mensagem que a pessoa manda no WhatsApp pedindo o acesso de teste. */
export function montarMensagemTeste(p: PedidoTeste): string {
  const linhas = [
    "Olá! Vi o Gerenciador OS 2.0 e quero testar.",
    "",
    `Meu nome: ${p.nome.trim()}`,
    `Empresa: ${p.empresa.trim()}`,
    `Plano de interesse: ${p.plano}`,
  ];
  if (p.tecnicos.trim()) linhas.push(`Técnicos em campo: ${p.tecnicos.trim()}`);
  linhas.push("", "Pode me mandar o link de acesso?");
  return linhas.join("\n");
}

/** Link do WhatsApp com a mensagem já escrita (ou null se o número não foi configurado). */
export function linkWhatsApp(mensagem: string, numero = WHATSAPP_NUMBER): string | null {
  const digitos = numero.replace(/\D/g, "");
  if (!digitos) return null;
  return `https://wa.me/${digitos}?text=${encodeURIComponent(mensagem)}`;
}
