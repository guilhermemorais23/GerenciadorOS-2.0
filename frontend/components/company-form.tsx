"use client";

/**
 * Formulário dos dados da empresa, compartilhado entre Configurações › Dados da empresa
 * e a tela de boas-vindas do 1º acesso (components/welcome-screen.tsx).
 * Nome, logo, CNPJ/CPF, telefone, e-mail e endereço. Campo vazio fica vazio (o exemplo
 * aparece só como placeholder, nunca como valor). A logo é salva na hora.
 */
import { useState, type ChangeEvent, type FormEvent } from "react";
import { CheckCircle2, ImagePlus, Loader2, Save, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import { fieldErrorsFromApi } from "@/lib/cadastros";
import {
  COMPANY_NAME_MAX,
  companyApi,
  companyDraftFrom,
  companyPayload,
  skipSetupPayload,
  validateCompany,
  type Company,
  type CompanyDraft,
} from "@/lib/empresa";
import { maskPhone } from "@/lib/format";
import {
  MAX_UPLOAD_BYTES,
  SETTINGS_ADDRESS_MAX,
  isSupportedImageType,
  maskCpfOrCnpj,
  reportPaths,
  reportsApi,
} from "@/lib/relatorio";
import { useBlobUrl } from "@/lib/use-blob-url";

/**
 * `mode="welcome"`: botões "Salvar e começar" e "Preencher depois" (os dois encerram as
 * boas-vindas). `mode="settings"`: botão "Salvar". `onDone` roda depois de gravar com sucesso.
 */
export function CompanyForm({
  initial,
  mode,
  userName,
  onBack,
  onDone,
}: {
  initial: Company;
  mode: "settings" | "welcome";
  /** Boas-vindas: nome da pessoa digitado no passo 1 (vai junto no PATCH). */
  userName?: string;
  /** Boas-vindas: volta ao passo 1 sem perder o que foi digitado. */
  onBack?: () => void;
  onDone: (company: Company) => void;
}) {
  const welcome = mode === "welcome";
  // "saved" = o que está no servidor; "draft" = o que está na tela.
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<CompanyDraft>(() => companyDraftFrom(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "skip" | null>(null);
  const [formError, setFormError] = useState("");
  const [savedOk, setSavedOk] = useState(false);
  const savedDraft = companyDraftFrom(saved);
  const dirty = Object.keys(companyPayload(draft, savedDraft)).length > 0;

  const set = <K extends keyof CompanyDraft>(key: K, value: CompanyDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
    setSavedOk(false);
  };

  /** Grava (PATCH) e avisa quem chamou. Em erro, a tela mantém tudo o que foi digitado. */
  async function send(kind: "save" | "skip", body: ReturnType<typeof companyPayload>) {
    setBusy(kind);
    setFormError("");
    try {
      const next = await companyApi.save(body);
      setSaved(next);
      setDraft(companyDraftFrom(next));
      setSavedOk(true);
      onDone(next);
    } catch (err) {
      const fields = fieldErrorsFromApi(err);
      if (Object.keys(fields).length > 0) setErrors(fields);
      setFormError(
        err instanceof ApiError ? err.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const problems = validateCompany(draft);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    if (!welcome && !dirty) return;
    void send(
      "save",
      companyPayload(draft, savedDraft, {
        finishSetup: welcome,
        userName: welcome ? userName : undefined,
      }),
    );
  }

  return (
    <form className="company-form" onSubmit={submit} noValidate>
      <LogoField
        hasLogo={saved.hasLogo}
        onChanged={(hasLogo) => setSaved((s) => ({ ...s, hasLogo }))}
      />
      <div className="pdf-form-grid">
        <label className="pdf-field pdf-field-wide" htmlFor="company-name">
          <span>Nome da empresa *</span>
          <input
            id="company-name"
            className="form-input"
            autoComplete="organization"
            maxLength={COMPANY_NAME_MAX * 2}
            placeholder="Ex.: Climatiza Assistência Técnica"
            value={draft.name}
            aria-invalid={errors.name ? true : undefined}
            onChange={(e) => set("name", e.target.value)}
          />
          {errors.name && <small className="cad-field-error">{errors.name}</small>}
        </label>
        <label className="pdf-field" htmlFor="company-document">
          <span>CNPJ ou CPF</span>
          <input
            id="company-document"
            className="form-input"
            inputMode="numeric"
            placeholder="00.000.000/0000-00"
            value={draft.document}
            aria-invalid={errors.document ? true : undefined}
            onChange={(e) => set("document", maskCpfOrCnpj(e.target.value))}
          />
          {errors.document && <small className="cad-field-error">{errors.document}</small>}
        </label>
        <label className="pdf-field" htmlFor="company-phone">
          <span>Telefone</span>
          <input
            id="company-phone"
            className="form-input"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="(00) 00000-0000"
            value={draft.phone}
            aria-invalid={errors.phone ? true : undefined}
            onChange={(e) => set("phone", maskPhone(e.target.value))}
          />
          {errors.phone && <small className="cad-field-error">{errors.phone}</small>}
        </label>
        <label className="pdf-field" htmlFor="company-email">
          <span>E-mail</span>
          <input
            id="company-email"
            className="form-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            maxLength={160}
            placeholder="contato@empresa.com.br"
            value={draft.email}
            aria-invalid={errors.email ? true : undefined}
            onChange={(e) => set("email", e.target.value)}
          />
          {errors.email && <small className="cad-field-error">{errors.email}</small>}
        </label>
        <label className="pdf-field" htmlFor="company-address">
          <span>Endereço</span>
          <input
            id="company-address"
            className="form-input"
            autoComplete="street-address"
            maxLength={SETTINGS_ADDRESS_MAX * 2}
            placeholder="Rua, número, bairro, cidade"
            value={draft.address}
            aria-invalid={errors.address ? true : undefined}
            onChange={(e) => set("address", e.target.value)}
          />
          {errors.address && <small className="cad-field-error">{errors.address}</small>}
        </label>
      </div>

      {formError && (
        <div className="cad-notice danger" role="alert">
          {formError}
        </div>
      )}
      <div className="pdf-settings-actions company-actions">
        {!welcome && savedOk && !dirty && (
          <span className="pdf-saved" role="status">
            <CheckCircle2 size={15} aria-hidden /> Salvo
          </span>
        )}
        {welcome && onBack && (
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={onBack}>
            Voltar
          </button>
        )}
        {welcome && (
          <button
            type="button"
            className="btn-secondary"
            disabled={busy !== null}
            onClick={() => void send("skip", skipSetupPayload(userName))}
          >
            {busy === "skip" ? "Aguarde…" : "Preencher depois"}
          </button>
        )}
        <button
          type="submit"
          className="btn-primary"
          disabled={busy !== null || (!welcome && !dirty)}
        >
          <Save size={16} aria-hidden />{" "}
          {busy === "save" ? "Salvando…" : welcome ? "Salvar e começar" : "Salvar"}
        </button>
      </div>
    </form>
  );
}

/** Logo da empresa: prévia, enviar e remover. Salva na hora (não espera o "Salvar"). */
export function LogoField({
  hasLogo,
  onChanged,
}: {
  hasLogo: boolean;
  onChanged: (hasLogo: boolean) => void;
}) {
  // Número da versão no endereço da prévia: muda a cada envio para buscar a logo nova.
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");
  const preview = useBlobUrl(hasLogo ? `${reportPaths.logo}?v=${version}` : null);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    if (!isSupportedImageType(file.type)) {
      setError("Use uma imagem PNG, JPG ou WebP.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("Imagem grande demais (máximo 8 MB).");
      return;
    }
    setBusy("upload");
    try {
      const next = await reportsApi.uploadLogo(file);
      setVersion((v) => v + 1);
      onChanged(next.hasLogo);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar a logo.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    setError("");
    try {
      const next = await reportsApi.removeLogo();
      setConfirmRemove(false);
      onChanged(next.hasLogo);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover a logo.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <fieldset className="pdf-logo">
      <legend>Logo (opcional)</legend>
      <div className="pdf-logo-row">
        <div className="pdf-logo-preview">
          {preview.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- imagem local (blob:)
            <img src={preview.url} alt="Logo atual da empresa" />
          ) : hasLogo && preview.loading ? (
            <Loader2 size={16} className="spin" aria-label="Carregando logo" />
          ) : (
            <span>LOGO</span>
          )}
        </div>
        <label className={`btn-secondary ${busy ? "is-busy" : ""}`}>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={busy !== null}
            onChange={(e) => void upload(e)}
          />
          <ImagePlus size={16} aria-hidden />
          {busy === "upload" ? "Enviando…" : hasLogo ? "Trocar imagem" : "Enviar imagem"}
        </label>
        {hasLogo &&
          (confirmRemove ? (
            <span className="pdf-inline-confirm">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy !== null}
                onClick={() => setConfirmRemove(false)}
              >
                Não
              </button>
              <button
                type="button"
                className="btn-danger solid"
                disabled={busy !== null}
                onClick={() => void remove()}
              >
                {busy === "remove" ? "Removendo…" : "Remover"}
              </button>
            </span>
          ) : (
            <button type="button" className="btn-danger" onClick={() => setConfirmRemove(true)}>
              <Trash2 size={16} aria-hidden /> Remover
            </button>
          ))}
      </div>
      <small
        className={error ? "cad-field-error" : "cad-field-hint"}
        role={error ? "alert" : undefined}
      >
        {error || "PNG, JPG ou WebP. A logo é salva na hora."}
      </small>
    </fieldset>
  );
}
