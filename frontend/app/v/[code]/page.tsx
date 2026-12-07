"use client";

import { useState, type ChangeEvent } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { canHashFiles, sha256OfFile } from "@/lib/arquivos";
import {
  formatDateTimeLong,
  formatPageCount,
  formatVerifyCode,
  groupHash,
  parseVerifyCodeParam,
  sameSha256,
  verifyPath,
  type PublicReport,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";

/**
 * /v/[code] — verificação pública do PDF da OS (aberta pelo QR code, SEM login).
 * Mostra se o documento é válido, se foi substituído por uma versão nova ou se não existe.
 * Só dados do documento (empresa, número da OS, datas, versão e hash): nada do cliente.
 * "Conferir arquivo" calcula o SHA-256 do PDF recebido aqui no navegador (o arquivo não é
 * enviado) e compara com o hash registrado.
 */
export default function VerifyReportPage() {
  const params = useParams<{ code: string }>();
  // Valida o formato ANTES de consultar a API ou mostrar qualquer coisa: o texto da URL
  // nunca aparece na tela; só a forma normalizada (XXXX-XXXX-XXXX) de um código válido.
  const code = parseVerifyCodeParam(params?.code);
  const query = useApiQuery<PublicReport>(code ? verifyPath(code) : null);
  const report = query.data && !query.error ? query.data : undefined;
  const notFound = query.error?.status === 404 || query.error?.status === 400;

  return (
    <div className="verify-page">
      <main className="verify-card">
        <div className="verify-brand">
          <BrandLogo size={34} />
        </div>
        <h1>Verificação de documento</h1>

        {!code ? (
          <div className="verify-status bad" role="alert">
            <XCircle size={24} aria-hidden />
            <div>
              <b>Código inválido</b>
              <p>
                O endereço aberto não tem um código de verificação válido. O código tem 12 letras e
                números, no formato XXXX-XXXX-XXXX: confira o código impresso no PDF ou leia o QR
                code de novo.
              </p>
            </div>
          </div>
        ) : query.loading && !query.error ? (
          <div className="verify-status neutral" role="status">
            <Loader2 size={22} className="spin" aria-hidden />
            <div>
              <b>Consultando o documento…</b>
            </div>
          </div>
        ) : notFound ? (
          <div className="verify-status bad" role="alert">
            <XCircle size={24} aria-hidden />
            <div>
              <b>Documento não encontrado</b>
              <p>
                O código <code>{formatVerifyCode(code)}</code> não corresponde a nenhum relatório
                emitido. Confira o código impresso no PDF ou fale com a empresa que enviou.
              </p>
            </div>
          </div>
        ) : query.error ? (
          <div className="verify-status neutral" role="alert">
            <AlertTriangle size={22} aria-hidden />
            <div>
              <b>Não foi possível consultar agora</b>
              <p>
                {query.error.status === 429
                  ? "Muitas consultas em pouco tempo. Espere um minuto e tente de novo."
                  : query.error.message}
              </p>
              <button type="button" className="btn-secondary" onClick={query.reload}>
                <RefreshCw size={16} aria-hidden /> Tentar de novo
              </button>
            </div>
          </div>
        ) : report ? (
          <>
            {report.status === "VALID" ? (
              <div className="verify-status ok" role="status">
                <ShieldCheck size={24} aria-hidden />
                <div>
                  <b>Documento válido</b>
                  <p>Este relatório foi emitido pelo sistema e é a versão mais recente.</p>
                </div>
              </div>
            ) : (
              <div className="verify-status warn" role="status">
                <AlertTriangle size={24} aria-hidden />
                <div>
                  <b>Documento substituído por uma versão mais nova</b>
                  <p>
                    Este relatório foi emitido pelo sistema, mas a OS foi reaberta e ganhou uma
                    versão nova
                    {report.supersededAt ? ` em ${formatDateTimeLong(report.supersededAt)}` : ""}.
                    Peça a versão atual à empresa.
                  </p>
                </div>
              </div>
            )}

            <dl className="verify-data">
              <div>
                <dt>Empresa</dt>
                <dd>{report.company}</dd>
              </div>
              <div>
                <dt>Ordem de serviço</dt>
                <dd>{report.workOrder}</dd>
              </div>
              <div>
                <dt>Emitido em</dt>
                <dd>{formatDateTimeLong(report.issuedAt)}</dd>
              </div>
              <div>
                <dt>Versão</dt>
                <dd>
                  {report.version}
                  {report.pageCount ? ` · ${formatPageCount(report.pageCount)}` : ""}
                </dd>
              </div>
              <div>
                <dt>Código</dt>
                <dd>
                  <code>{report.code}</code>
                </dd>
              </div>
              <div className="wide">
                <dt>Impressão digital (SHA-256)</dt>
                <dd>
                  <code className="verify-hash">{groupHash(report.sha256)}</code>
                </dd>
              </div>
            </dl>

            <FileCheck expected={report.sha256} />
          </>
        ) : null}

        <p className="verify-foot">
          Verificação feita pelo Gerenciador OS. Esta página não mostra dados pessoais do cliente.
        </p>
      </main>
    </div>
  );
}

type CheckResult =
  | { state: "idle" }
  | { state: "working"; name: string }
  | { state: "match"; name: string }
  | { state: "mismatch"; name: string }
  | { state: "error"; message: string };

/** "Conferir arquivo": a pessoa escolhe o PDF que recebeu e o hash é calculado aqui. */
function FileCheck({ expected }: { expected: string }) {
  const [result, setResult] = useState<CheckResult>({ state: "idle" });
  const supported = canHashFiles();

  async function check(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setResult({ state: "working", name: file.name });
    try {
      const hash = await sha256OfFile(file);
      setResult({ state: sameSha256(hash, expected) ? "match" : "mismatch", name: file.name });
    } catch {
      setResult({ state: "error", message: "Não foi possível ler o arquivo. Tente de novo." });
    }
  }

  return (
    <section className="verify-file" aria-labelledby="verify-file-title">
      <h2 id="verify-file-title">
        <FileSearch size={17} aria-hidden /> Conferir arquivo
      </h2>
      <p>
        Escolha o PDF que você recebeu para ver se ele é idêntico ao documento emitido. O arquivo
        não é enviado: a conta é feita aqui, no seu aparelho.
      </p>
      {supported ? (
        <label className={`btn-primary verify-pick ${result.state === "working" ? "is-busy" : ""}`}>
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            disabled={result.state === "working"}
            onChange={(e) => void check(e)}
          />
          <FileSearch size={17} aria-hidden />
          {result.state === "working" ? "Conferindo…" : "Escolher o PDF"}
        </label>
      ) : (
        <p className="cad-field-hint">
          Este navegador não consegue fazer a conferência (precisa de conexão segura https).
        </p>
      )}
      {result.state === "match" && (
        <div className="verify-status ok small" role="status">
          <CheckCircle2 size={20} aria-hidden />
          <div>
            <b>O arquivo confere.</b>
            <p>“{result.name}” é idêntico ao documento emitido.</p>
          </div>
        </div>
      )}
      {result.state === "mismatch" && (
        <div className="verify-status bad small" role="alert">
          <XCircle size={20} aria-hidden />
          <div>
            <b>O arquivo NÃO confere.</b>
            <p>
              “{result.name}” é diferente do documento emitido: pode ser outro arquivo ou ter sido
              alterado. Peça o PDF original à empresa.
            </p>
          </div>
        </div>
      )}
      {result.state === "error" && (
        <p className="cad-field-error" role="alert">
          {result.message}
        </p>
      )}
    </section>
  );
}
