import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { ThemeSync } from "@/components/theme-sync";
import { AuthProvider } from "@/lib/auth";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gerenciador OS 2.0",
  description: "Gestão de ordens de serviço para equipes de operação e campo.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // data-theme="dark" é o padrão vindo do servidor; o script abaixo troca para o tema
    // salvo antes da primeira pintura. suppressHydrationWarning: o React aceita o atributo
    // que o script mudou, em vez de reclamar de diferença na hidratação.
    <html lang="pt-BR" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeSync />
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </body>
    </html>
  );
}
