import type { NextConfig } from "next";

/**
 * Na hospedagem, as telas e a API ficam no mesmo endereço: o navegador chama /api neste site e
 * o Next repassa para a API pela rede interna. Sem isso o login não funcionaria nos endereços
 * grátis da Railway, que o navegador trata como sites diferentes e não envia o cookie.
 * No desenvolvimento API_INTERNAL_URL fica vazia e o navegador chama a API direto.
 */
const apiInternalUrl = process.env.API_INTERNAL_URL?.replace(/\/$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    if (!apiInternalUrl) return [];
    return [{ source: "/api/:path*", destination: `${apiInternalUrl}/api/:path*` }];
  },
};
export default nextConfig;
