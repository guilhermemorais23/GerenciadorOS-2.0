import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Gerenciador OS 2.0",
  description: "Gestão de ordens de serviço para equipes de operação e campo.",
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
