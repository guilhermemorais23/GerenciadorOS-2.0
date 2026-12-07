"use client";

import { useState, type ChangeEvent, type CSSProperties, type FormEvent } from "react";
import {
  CheckCircle2,
  Eye,
  ImagePlus,
  Info,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import { openPdfInNewTab } from "@/lib/arquivos";
import { fieldErrorsFromApi } from "@/lib/cadastros";
import { maskPhone } from "@/lib/format";
import {
  BRAND_COLOR_SUGGESTIONS,
  MAX_UPLOAD_BYTES,
  REPORT_OPTIONS,
  REPORT_TEMPLATES,
  SETTINGS_ADDRESS_MAX,
  SETTINGS_WARRANTY_MAX,
  isSupportedImageType,
  maskCpfOrCnpj,
  normalizeHexColor,
  reportPaths,
  reportSettingsPayload,
  reportsApi,
  settingsDraftFrom,
  validateReportSettings,
  type ReportOptionKey,
  type ReportSettings,
  type ReportSettingsDraft,
  type ReportTemplate,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";
import { useBlobUrl } from "@/lib/use-blob-url";

/**
 * Configurações › Relatório PDF (só dono e administrador — settings:manage).
 * Modelo (5 cards), cor da empresa, logo, dados que saem no cabeçalho do PDF, texto
 * padrão da garantia e os interruptores "o que sai no PDF" (sim/não). "Ver exemplo" usa o
 * modelo, a cor e os interruptores escolhidos mesmo antes de salvar.
 */
export function ReportSettingsSection() {
  const query = useApiQuery<ReportSettings>(reportPaths.settings);
  if (!query.data) {
    return query.error ? (
      <div className="cad-notice danger" role="alert">
        {query.error.status === 403
          ? "Só o proprietário e os administradores mudam o relatório PDF."
          : query.error.message}{" "}
        {query.error.status !== 403 && (
          <button type="button" className="pdf-link-btn" onClick={query.reload}>
            <RefreshCw size={14} aria-hidden /> Tentar de novo
          </button>
        )}
      </div>
    ) : (
      <div className="detail-empty" role="status">
        <Loader2 size={16} className="spin" aria-hidden /> Carregando…
      </div>
    );
  }
  return <ReportSettingsForm initial={query.data} />;
}

function ReportSettingsForm({ initial }: { initial: ReportSettings }) {
  // "saved" = o que está no servidor; "draft" = o que está na tela.
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<ReportSettingsDraft>(() => settingsDraftFrom(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [savedOk, setSavedOk] = useState(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState("");
  const payload = reportSettingsPayload(draft, settingsDraftFrom(saved));
  const dirty = Object.keys(payload).length > 0;
  const color = normalizeHexColor(draft.brandColor) ?? "#1264ed";
  const isSuggested = BRAND_COLOR_SUGGESTIONS.some((c) => c.value === color);

  const set = <K extends keyof ReportSettingsDraft>(key: K, value: ReportSettingsDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
    setSavedOk(false);
  };

  /** Liga/desliga um item do PDF (vale ao salvar; o "Ver exemplo" já mostra). */
  const toggleOption = (key: ReportOptionKey) => {
    setDraft((d) => ({ ...d, options: { ...d.options, [key]: !d.options[key] } }));
    setSavedOk(false);
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    const problems = validateReportSettings(draft);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    if (!dirty) return;
    setSaving(true);
    setFormError("");
    try {
      const next = await reportsApi.saveSettings(payload);
      setSaved(next);
      setDraft(settingsDraftFrom(next));
      setSavedOk(true);
    } catch (err) {
      const fields = fieldErrorsFromApi(err);
      if (Object.keys(fields).length > 0) setErrors(fields);
      setFormError(
        err instanceof ApiError ? err.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function showSample() {
    setSampleBusy(true);
    setSampleError("");
    try {
      await openPdfInNewTab(
        () => reportsApi.sample(draft.template, color, draft.options),
        `Exemplo-${draft.template}.pdf`,
      );
    } catch (err) {
      setSampleError(
        err instanceof ApiError ? err.message : "Não foi possível abrir o exemplo. Tente de novo.",
      );
    } finally {
      setSampleBusy(false);
    }
  }

  return (
    <form className="pdf-settings" onSubmit={(e) => void save(e)} noValidate>
      <div className="settings-section-head">
        <h2>Relatório PDF da OS</h2>
        <p>
          Escolha como o relatório chega ao seu cliente quando a OS é concluída. Logo, cor e dados
          da empresa valem para qualquer modelo.
        </p>
      </div>

      <fieldset className="pdf-templates">
        <legend>Modelo</legend>
        <div className="pdf-template-grid">
          {REPORT_TEMPLATES.map((template) => {
            const selected = draft.template === template.value;
            return (
              <label key={template.value} className={`pdf-template ${selected ? "selected" : ""}`}>
                <input
                  type="radio"
                  name="report-template"
                  className="sr-only"
                  value={template.value}
                  checked={selected}
                  onChange={() => set("template", template.value)}
                />
                <TemplateThumb template={template.value} color={color} />
                <b>
                  {template.label}
                  {selected && <CheckCircle2 size={15} aria-hidden />}
                </b>
                <small>{template.description}</small>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="pdf-brand-row">
        <fieldset className="pdf-colors">
          <legend>
            <Palette size={14} aria-hidden /> Cor da empresa
          </legend>
          <div className="pdf-color-row">
            {BRAND_COLOR_SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion.value}
                type="button"
                className={`pdf-swatch ${color === suggestion.value ? "selected" : ""}`}
                style={{ background: suggestion.value }}
                aria-label={suggestion.label}
                aria-pressed={color === suggestion.value}
                title={suggestion.label}
                onClick={() => set("brandColor", suggestion.value)}
              />
            ))}
            {/* Outra cor: o seletor nativo do navegador abre ao tocar no botão. */}
            <label className={`pdf-swatch-other ${isSuggested ? "" : "selected"}`}>
              <input
                type="color"
                className="sr-only"
                value={color}
                onChange={(e) => set("brandColor", e.target.value)}
              />
              {!isSuggested && <span className="pdf-swatch-dot" style={{ background: color }} />}
              Outra…
            </label>
          </div>
          <small className={errors.brandColor ? "cad-field-error" : "cad-field-hint"}>
            {errors.brandColor || `Cor escolhida: ${color}`}
          </small>
        </fieldset>
        <LogoField
          hasLogo={saved.hasLogo}
          onChanged={(next) => setSaved((s) => ({ ...s, hasLogo: next.hasLogo }))}
        />
      </div>

      <section className="pdf-company" aria-labelledby="pdf-company-title">
        <h3 id="pdf-company-title">Dados da empresa no PDF</h3>
        <p className="pdf-muted-line">
          Nome: <b>{saved.name}</b>
        </p>
        <div className="pdf-form-grid">
          <label className="pdf-field" htmlFor="pdf-document">
            <span>CNPJ ou CPF</span>
            <input
              id="pdf-document"
              className="form-input"
              inputMode="numeric"
              placeholder="00.000.000/0000-00"
              value={draft.document}
              aria-invalid={errors.document ? true : undefined}
              onChange={(e) => set("document", maskCpfOrCnpj(e.target.value))}
            />
            {errors.document && <small className="cad-field-error">{errors.document}</small>}
          </label>
          <label className="pdf-field" htmlFor="pdf-phone">
            <span>Telefone</span>
            <input
              id="pdf-phone"
              className="form-input"
              type="tel"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={draft.phone}
              aria-invalid={errors.phone ? true : undefined}
              onChange={(e) => set("phone", maskPhone(e.target.value))}
            />
            {errors.phone && <small className="cad-field-error">{errors.phone}</small>}
          </label>
          <label className="pdf-field" htmlFor="pdf-email">
            <span>E-mail</span>
            <input
              id="pdf-email"
              className="form-input"
              type="email"
              inputMode="email"
              maxLength={160}
              placeholder="contato@empresa.com.br"
              value={draft.email}
              aria-invalid={errors.email ? true : undefined}
              onChange={(e) => set("email", e.target.value)}
            />
            {errors.email && <small className="cad-field-error">{errors.email}</small>}
          </label>
          <label className="pdf-field" htmlFor="pdf-address">
            <span>Endereço</span>
            <input
              id="pdf-address"
              className="form-input"
              maxLength={SETTINGS_ADDRESS_MAX * 2}
              placeholder="Rua, número, bairro, cidade"
              value={draft.address}
              aria-invalid={errors.address ? true : undefined}
              onChange={(e) => set("address", e.target.value)}
            />
            {errors.address && <small className="cad-field-error">{errors.address}</small>}
          </label>
          <label className="pdf-field pdf-field-wide" htmlFor="pdf-warranty-terms">
            <span>Texto padrão da garantia</span>
            <textarea
              id="pdf-warranty-terms"
              className="form-input form-textarea"
              maxLength={SETTINGS_WARRANTY_MAX * 2}
              placeholder="Ex.: A garantia cobre o serviço executado e não cobre mau uso…"
              value={draft.warrantyTerms}
              aria-invalid={errors.warrantyTerms ? true : undefined}
              onChange={(e) => set("warrantyTerms", e.target.value)}
            />
            <small className={errors.warrantyTerms ? "cad-field-error" : "cad-field-hint"}>
              {errors.warrantyTerms ||
                `${draft.warrantyTerms.trim().length}/${SETTINGS_WARRANTY_MAX} caracteres`}
            </small>
          </label>
        </div>
      </section>

      <section className="pdf-options" aria-labelledby="pdf-options-title">
        <h3 id="pdf-options-title">O que sai no PDF</h3>
        <p className="pdf-muted-line">
          Desligue o que não quer mostrar ao cliente. O resto do PDF se reorganiza sem deixar
          buraco. Use “Ver exemplo em PDF” para conferir antes de salvar.
        </p>
        <ul className="pdf-switches">
          {REPORT_OPTIONS.map((option) => {
            const on = draft.options[option.key];
            const id = `pdf-option-${option.key}`;
            return (
              <li key={option.key}>
                <button
                  id={id}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-labelledby={`${id}-label`}
                  aria-describedby={`${id}-hint`}
                  className="pdf-switch"
                  onClick={() => toggleOption(option.key)}
                >
                  <span className="pdf-switch-track" aria-hidden>
                    <span className="pdf-switch-thumb" />
                  </span>
                  <span className="pdf-switch-state" aria-hidden>
                    {on ? "Sim" : "Não"}
                  </span>
                </button>
                {/* O texto também liga/desliga (label de um botão aciona o botão). O nome
                    lido pelo leitor de tela é só o título; a explicação vai como descrição. */}
                <label htmlFor={id} className="pdf-switch-text">
                  <b id={`${id}-label`}>{option.label}</b>
                  <small id={`${id}-hint`}>{option.hint}</small>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="settings-info">
        <Info size={18} aria-hidden />
        <span>
          <b>Vale para as próximas OS concluídas</b>
          <small>OS antigas mantêm o PDF já gerado.</small>
        </span>
      </div>

      {formError && (
        <div className="cad-notice danger" role="alert">
          {formError}
        </div>
      )}
      {sampleError && (
        <div className="cad-notice danger" role="alert">
          {sampleError}
        </div>
      )}
      <div className="pdf-settings-actions">
        {savedOk && !dirty && (
          <span className="pdf-saved" role="status">
            <CheckCircle2 size={15} aria-hidden /> Salvo
          </span>
        )}
        <button
          type="button"
          className="btn-secondary"
          disabled={sampleBusy}
          onClick={() => void showSample()}
        >
          <Eye size={16} aria-hidden /> {sampleBusy ? "Gerando exemplo…" : "Ver exemplo em PDF"}
        </button>
        <button type="submit" className="btn-primary" disabled={!dirty || saving}>
          <Save size={16} aria-hidden /> {saving ? "Salvando…" : "Salvar"}
        </button>
      </div>
    </form>
  );
}

/** Logo da empresa: prévia, enviar e remover. Salva na hora (não espera o "Salvar"). */
function LogoField({
  hasLogo,
  onChanged,
}: {
  hasLogo: boolean;
  onChanged: (settings: ReportSettings) => void;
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
      onChanged(next);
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
      onChanged(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover a logo.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <fieldset className="pdf-logo">
      <legend>Logo</legend>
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

/**
 * Miniatura desenhada em CSS de cada modelo (papel branco nos dois temas, como o PDF).
 * A cor da empresa entra pela variável --cor.
 */
function TemplateThumb({ template, color }: { template: ReportTemplate; color: string }) {
  const style = { "--cor": color } as CSSProperties;
  return (
    <div className={`pdf-thumb pdf-thumb-${template.toLowerCase()}`} style={style} aria-hidden>
      {template === "CLASSIC" && (
        <>
          <i className="bar" />
          <div className="row between">
            <i className="logo" />
            <i className="title" />
          </div>
          <div className="row">
            <i className="box" />
            <i className="box" />
          </div>
          <i className="line" />
          <i className="line short" />
          <i className="box tall" />
          <i className="total" />
        </>
      )}
      {template === "BAND" && (
        <>
          <div className="band">
            <i className="logo white" />
            <i className="title white" />
          </div>
          <div className="body">
            <div className="row">
              <i className="chip" />
              <i className="chip" />
              <i className="chip" />
            </div>
            <i className="line" />
            <i className="line short" />
            <i className="strip" />
            <i className="box" />
          </div>
        </>
      )}
      {template === "MINIMAL" && (
        <>
          <i className="logo dashed" />
          <i className="dot" />
          <i className="title gray" />
          <i className="rule" />
          <i className="line" />
          <i className="rule" />
          <i className="line short" />
          <i className="rule" />
          <i className="total gray" />
        </>
      )}
      {template === "COMPACT" && (
        <>
          <i className="head-rule" />
          <i className="line" />
          <i className="line short" />
          <i className="box" />
          <div className="row">
            <i className="photo" />
            <i className="photo" />
            <i className="photo" />
            <i className="photo" />
          </div>
          <div className="row">
            <i className="box wide" />
            <i className="box soft" />
          </div>
        </>
      )}
      {template === "FORM" && (
        <>
          <i className="cell" />
          <i className="sep" />
          <i className="cell" />
          <i className="sep" />
          <i className="cell tall" />
          <i className="sep" />
          <i className="cell" />
        </>
      )}
    </div>
  );
}
