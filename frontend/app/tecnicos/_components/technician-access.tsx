"use client";

import { useState } from "react";
import { Copy, MessageCircle } from "lucide-react";
import { Field, FormError, LoadState, fieldAria } from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import {
  accessActionLabel,
  accessApi,
  accessPaths,
  accessSummary,
  emailSentNotice,
  fullInvitationUrl,
  inviteEmailError,
  whatsappInviteUrl,
  type InviteResult,
  type TechnicianAccess,
} from "@/lib/acesso-tecnico";
import { useAuth } from "@/lib/auth";
import { fieldErrorsFromApi, LIMITS, type Technician } from "@/lib/cadastros";
import { useApiQuery } from "@/lib/use-api";

/**
 * Acesso do técnico ao aplicativo (convite por e-mail). Fica FORA do <form> do cadastro, para
 * os botões daqui nunca salvarem o cadastro. O servidor decide tudo; a tela só mostra o estado
 * e as ações que fazem sentido. O link do convite só aparece na resposta de "Convidar".
 */
export function TechnicianAccessCard({ technician }: { technician: Technician }) {
  const { state } = useAuth();
  const companyName =
    state.status === "authenticated" && state.session.kind === "organization"
      ? state.session.organization.name
      : "Sua empresa";
  const query = useApiQuery<TechnicianAccess>(accessPaths(technician.id).get);
  // E-mail digitado (null = ainda não mexeu: usa o do acesso ou o do cadastro).
  const [typed, setTyped] = useState<string | null>(null);
  const [emailError, setEmailError] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState("");

  const access = query.data;
  if (!access) {
    return (
      <section className="panel cad-form cad-access" aria-label="Acesso ao aplicativo">
        {query.error ? (
          <LoadState error={query.error} onRetry={query.reload} listHref="/tecnicos" />
        ) : (
          <p className="cad-field-hint">Carregando o acesso do técnico…</p>
        )}
      </section>
    );
  }

  const email = typed ?? access.email ?? technician.email ?? "";
  const showEmailField = access.status !== "ACTIVE";

  async function sendInvite() {
    const problem = inviteEmailError(email);
    setEmailError(problem);
    setFormError("");
    if (problem) return;
    setBusy(true);
    setCopied("");
    try {
      const result = await accessApi.invite(technician.id, email.trim());
      setInvite(result);
      setTyped(null);
      query.reload();
    } catch (err) {
      const fromServer = fieldErrorsFromApi(err);
      if (fromServer.email) setEmailError(fromServer.email);
      else setFormError(err instanceof ApiError ? err.message : "Não foi possível convidar.");
    } finally {
      setBusy(false);
    }
  }

  async function removeAccess() {
    setBusy(true);
    setFormError("");
    try {
      await accessApi.remove(technician.id);
      setInvite(null);
      setConfirmingRemove(false);
      query.reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Não foi possível remover o acesso.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("Link copiado.");
    } catch {
      setCopied("Não foi possível copiar: selecione o link e copie à mão.");
    }
  }

  const link = invite ? fullInvitationUrl(invite.invitationUrl, window.location.origin) : "";
  const whatsapp = invite
    ? whatsappInviteUrl(technician.phone, link, technician.name, companyName)
    : null;
  const pending = access.status === "PENDING";

  return (
    <section className="panel cad-form cad-access" aria-label="Acesso ao aplicativo">
      <div className="cad-card">
        <div>
          <b>Acesso ao aplicativo</b>
          <p>{accessSummary(access)}</p>
        </div>
        {access.status === "ACTIVE" &&
          (confirmingRemove ? (
            <div className="cad-confirm">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => setConfirmingRemove(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-danger solid"
                disabled={busy}
                onClick={() => void removeAccess()}
              >
                {busy ? "Aguarde…" : "Sim, remover acesso"}
              </button>
            </div>
          ) : (
            <button type="button" className="btn-danger" onClick={() => setConfirmingRemove(true)}>
              Remover acesso
            </button>
          ))}
      </div>

      {access.status === "ACTIVE" && confirmingRemove && (
        <div className="cad-notice warning">
          O técnico perde o acesso agora e é desconectado. O cadastro e as OS dele continuam.
        </div>
      )}

      {showEmailField && (
        <div className="client-form-grid">
          <Field
            id="technician-invite-email"
            label="E-mail de acesso do técnico *"
            error={emailError}
            hint="É com este e-mail que ele vai entrar."
            wide
          >
            <input
              {...fieldAria("technician-invite-email", emailError, "hint")}
              className="form-input"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="tecnico@email.com"
              maxLength={LIMITS.email}
              value={email}
              onChange={(e) => {
                setTyped(e.target.value);
                setEmailError("");
              }}
            />
          </Field>
        </div>
      )}

      {pending && confirmingRemove && (
        <div className="cad-notice warning">
          O link atual deixa de funcionar e o técnico não consegue criar a senha.
        </div>
      )}

      {formError && <FormError message={formError} />}

      {showEmailField && (
        <div className="new-os-actions">
          {pending && confirmingRemove ? (
            <>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => setConfirmingRemove(false)}
              >
                Voltar
              </button>
              <button
                type="button"
                className="btn-danger solid"
                disabled={busy}
                onClick={() => void removeAccess()}
              >
                {busy ? "Aguarde…" : "Sim, cancelar convite"}
              </button>
            </>
          ) : (
            <>
              {pending && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => setConfirmingRemove(true)}
                >
                  Cancelar convite
                </button>
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={busy}
                onClick={() => void sendInvite()}
              >
                {busy ? "Aguarde…" : accessActionLabel(access.status)}
              </button>
            </>
          )}
        </div>
      )}

      {invite && (
        <div className="cad-notice info" role="status">
          <p className="cad-access-note">
            {emailSentNotice(invite.emailSent, invite.access.email ?? email)}
          </p>
          <input
            className="form-input"
            readOnly
            aria-label="Link do convite"
            value={link}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="new-os-actions">
            <button type="button" className="btn-secondary" onClick={() => void copyLink(link)}>
              <Copy size={16} /> Copiar link
            </button>
            {whatsapp && (
              <a
                className="btn-secondary"
                href={whatsapp}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={16} /> Mandar no WhatsApp
              </a>
            )}
          </div>
          {copied && <p role="status">{copied}</p>}
          <p>
            Este link só aparece agora e vale 7 dias. Quem abrir pode criar a senha e entrar como
            este técnico: mande só para ele.
          </p>
        </div>
      )}
    </section>
  );
}
