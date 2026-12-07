"use client";

import { useRef, useState, type FormEvent } from "react";
import { Loader2, PenLine, RefreshCw, Save, Trash2, X } from "lucide-react";
import { Panel } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { WorkOrderDetail } from "@/lib/ordens";
import {
  SIGNER_NAME_MAX,
  formatDateTimeLong,
  reportPaths,
  reportsApi,
  validateSignerName,
  type SignatureRole,
  type WorkOrderSignature,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";
import { useBlobUrl } from "@/lib/use-blob-url";
import { SignaturePad, type SignaturePadHandle } from "./signature-pad";

/**
 * Bloco "Assinaturas": a do cliente (vai no PDF) e a do técnico (opcional).
 * Quem pode coletar (permissions.canCollect) assina na tela; os outros só veem.
 */
export function OrderSignatures({
  order,
  onChanged,
}: {
  order: WorkOrderDetail;
  /** Assinatura salva/apagada (o histórico muda) ou OS travada: o detalhe recarrega. */
  onChanged: () => void;
}) {
  const { state } = useAuth();
  const query = useApiQuery<{ data: WorkOrderSignature[] }>(reportPaths.signatures(order.id));
  const sessionName = state.status === "authenticated" ? state.session.user.name : "";
  const find = (role: SignatureRole) => query.data?.data.find((s) => s.role === role) ?? null;
  const changed = () => {
    query.reload();
    onChanged();
  };

  return (
    <Panel>
      <div className="detail-panel-title">
        <h2>
          <PenLine size={16} aria-hidden /> Assinaturas
        </h2>
        <span className="detail-muted">Vão no PDF</span>
      </div>
      {query.error && !query.data ? (
        <div className="cad-notice danger" role="alert">
          {query.error.message}{" "}
          <button type="button" className="pdf-link-btn" onClick={query.reload}>
            <RefreshCw size={14} aria-hidden /> Tentar de novo
          </button>
        </div>
      ) : !query.data ? (
        <div className="detail-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden /> Carregando assinaturas…
        </div>
      ) : (
        <div className="sig-blocks">
          <SignatureBlock
            orderId={order.id}
            role="CUSTOMER"
            title="Assinatura do cliente"
            defaultName={order.customer.name}
            signature={find("CUSTOMER")}
            canCollect={order.permissions.canCollect}
            onChanged={changed}
          />
          <SignatureBlock
            orderId={order.id}
            role="TECHNICIAN"
            title="Assinatura do técnico (opcional)"
            defaultName={order.technician?.name ?? sessionName}
            signature={find("TECHNICIAN")}
            canCollect={order.permissions.canCollect}
            onChanged={changed}
          />
        </div>
      )}
    </Panel>
  );
}

function SignatureBlock({
  orderId,
  role,
  title,
  defaultName,
  signature,
  canCollect,
  onChanged,
}: {
  orderId: string;
  role: SignatureRole;
  title: string;
  defaultName: string;
  signature: WorkOrderSignature | null;
  canCollect: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = `os-sign-${role.toLowerCase()}`;

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await reportsApi.deleteSignature(orderId, role);
      setConfirmDelete(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível apagar. Tente de novo.");
      if (err instanceof ApiError && err.status === 409) onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sig-block" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{title}</h3>
      {editing && canCollect ? (
        <SignatureForm
          id={id}
          orderId={orderId}
          role={role}
          defaultName={signature?.signerName ?? defaultName}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
          onLocked={onChanged}
        />
      ) : signature ? (
        <>
          <SignatureImage orderId={orderId} signature={signature} />
          <p className="sig-meta">
            Assinado por <b>{signature.signerName}</b> em {formatDateTimeLong(signature.signedAt)}
            <span> · coletada por {signature.collectedByName}</span>
          </p>
          {canCollect &&
            (confirmDelete ? (
              <div className="sig-actions" role="group" aria-label="Apagar a assinatura?">
                <span>Apagar a assinatura?</span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                >
                  Não
                </button>
                <button
                  type="button"
                  className="btn-danger solid"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  {busy ? "Apagando…" : "Sim, apagar"}
                </button>
              </div>
            ) : (
              <div className="sig-actions">
                <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
                  <PenLine size={16} aria-hidden /> Assinar de novo
                </button>
                <button type="button" className="btn-danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={16} aria-hidden /> Apagar
                </button>
              </div>
            ))}
        </>
      ) : canCollect ? (
        <button type="button" className="btn-primary sig-start" onClick={() => setEditing(true)}>
          <PenLine size={16} aria-hidden /> Coletar assinatura
        </button>
      ) : (
        <p className="pdf-muted-line">Ainda não assinada.</p>
      )}
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}

/** Imagem da assinatura salva (sempre sobre fundo claro, como no PDF). */
function SignatureImage({
  orderId,
  signature,
}: {
  orderId: string;
  signature: WorkOrderSignature;
}) {
  // signedAt no endereço: ao assinar de novo, a imagem nova é buscada.
  const image = useBlobUrl(
    `${reportPaths.signatureFile(orderId, signature.role)}?v=${encodeURIComponent(signature.signedAt)}`,
  );
  return (
    <div className="sig-image">
      {image.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- imagem local (blob:)
        <img src={image.url} alt={`Assinatura de ${signature.signerName}`} />
      ) : image.failed ? (
        <span>Não foi possível carregar a assinatura.</span>
      ) : (
        <Loader2 size={18} className="spin" aria-label="Carregando assinatura" />
      )}
    </div>
  );
}

function SignatureForm({
  id,
  orderId,
  role,
  defaultName,
  onCancel,
  onSaved,
  onLocked,
}: {
  id: string;
  orderId: string;
  role: SignatureRole;
  defaultName: string;
  onCancel: () => void;
  onSaved: () => void;
  onLocked: () => void;
}) {
  const pad = useRef<SignaturePadHandle>(null);
  const [name, setName] = useState(defaultName);
  const [nameError, setNameError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = validateSignerName(name);
    setNameError(problem ?? "");
    if (pad.current?.isEmpty()) {
      setError("Assine no quadro antes de salvar.");
      return;
    }
    if (problem) return;
    setSaving(true);
    setError("");
    try {
      await reportsApi.sign(orderId, role, name, pad.current?.toDataUrl() ?? "");
      onSaved();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.code === "EMPTY_SIGNATURE"
            ? "A assinatura ficou vazia. Assine no quadro e salve de novo."
            : err.message
          : "Não foi possível salvar a assinatura. Tente de novo.",
      );
      if (err instanceof ApiError && err.code === "WORK_ORDER_LOCKED") onLocked();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="sig-form" onSubmit={(e) => void save(e)} noValidate>
      <label className="pdf-field" htmlFor={`${id}-name`}>
        <span>Nome de quem assina</span>
        <input
          id={`${id}-name`}
          className="form-input"
          autoComplete="name"
          maxLength={SIGNER_NAME_MAX}
          value={name}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${id}-name-error` : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setNameError("");
          }}
        />
        {nameError && (
          <small id={`${id}-name-error`} className="cad-field-error">
            {nameError}
          </small>
        )}
      </label>
      <SignaturePad
        ref={pad}
        label={
          role === "CUSTOMER"
            ? "Quadro de assinatura do cliente"
            : "Quadro de assinatura do técnico"
        }
        // Começou a desenhar ou limpou o quadro: o aviso anterior ("Assine no quadro…")
        // não vale mais.
        onChange={() => setError("")}
      />
      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="sig-actions">
        <button type="button" className="btn-secondary" disabled={saving} onClick={onCancel}>
          <X size={16} aria-hidden /> Cancelar
        </button>
        <button type="submit" className="btn-primary" disabled={saving}>
          <Save size={16} aria-hidden /> {saving ? "Salvando…" : "Salvar assinatura"}
        </button>
      </div>
    </form>
  );
}
