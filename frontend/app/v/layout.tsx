import type { Metadata } from "next";

/**
 * Página pública de verificação do PDF (aberta pelo QR code). Fica fora do menu do sistema
 * (ver PUBLIC_ROUTES no AppShell) e não deve aparecer em buscadores.
 */
export const metadata: Metadata = {
  title: "Verificar documento · Gerenciador OS",
  description: "Confira se o relatório de OS que você recebeu é autêntico.",
  robots: { index: false, follow: false },
};

export default function VerifyLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
