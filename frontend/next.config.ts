import type { NextConfig } from "next";

/**
 * Na hospedagem, as telas e a API ficam no mesmo endereço: o navegador chama /api neste site e
 * o Next repassa para a API pela rede interna. Sem isso o login não funcionaria nos endereços
 * grátis da Railway, que o navegador trata como sites diferentes e não envia o cookie.
 * No desenvolvimento API_INTERNAL_URL fica vazia e o navegador chama a API direto.
 */
const apiInternalUrl = process.env.API_INTERNAL_URL?.replace(/\/$/, "");

/** Proteções das telas. As respostas da API já trazem as próprias (Helmet). */
const securityHeaders = [
  // Nenhum site pode abrir o sistema dentro dele e enganar a pessoa com cliques.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // O link de convite tem um código secreto no endereço: ele não pode ir para outros sites.
  { key: "Referrer-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/((?!api/).*)", headers: securityHeaders }];
  },
  async rewrites() {
    if (!apiInternalUrl) return [];
    return [{ source: "/api/:path*", destination: `${apiInternalUrl}/api/:path*` }];
  },
};
export default nextConfig;
