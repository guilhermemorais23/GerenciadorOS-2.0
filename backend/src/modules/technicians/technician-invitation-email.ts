/** Escapa texto para o HTML do e-mail (nome de empresa/técnico vem de usuário). */
const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** E-mail do convite do técnico: assunto de uma linha só, botão com o link e a validade. */
export function technicianInvitationEmail(input: {
  companyName: string;
  technicianName: string;
  url: string;
  expiresAt: Date;
}) {
  const subject = `${input.companyName} convidou você para o Gerenciador OS`.replace(
    /[\r\n]+/g,
    " ",
  );
  const until = input.expiresAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const text = [
    `Olá, ${input.technicianName}!`,
    "",
    `${input.companyName} liberou o seu acesso ao Gerenciador OS. Crie a sua senha pelo link abaixo (vale até ${until}):`,
    input.url,
  ].join("\n");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#0f172a"><h2 style="margin:0 0 12px">Olá, ${esc(input.technicianName)}!</h2><p><b>${esc(input.companyName)}</b> liberou o seu acesso ao Gerenciador OS. Crie a sua senha pelo botão abaixo.</p><p style="margin-top:20px"><a href="${esc(input.url)}" style="background:#1264ed;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Criar minha senha</a></p><p style="margin-top:16px;color:#64748b">O link vale até ${esc(until)}.</p></div>`;
  return { subject, text, html };
}
