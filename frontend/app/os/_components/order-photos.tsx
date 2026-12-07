"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, ImageIcon, ImagePlus, Loader2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { Panel } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { compressPhoto } from "@/lib/arquivos";
import {
  MAX_UPLOAD_BYTES,
  PHOTO_CAPTION_MAX,
  PHOTO_PHASE_LABELS,
  photoErrorMessage,
  reportPaths,
  reportsApi,
  type PhotoPhase,
  type WorkOrderPhoto,
} from "@/lib/relatorio";
import { useApiQuery } from "@/lib/use-api";
import { useBlobUrl } from "@/lib/use-blob-url";

type PhotoList = { data: WorkOrderPhoto[]; maxPerPhase: number };

const PHASES: PhotoPhase[] = ["BEFORE", "AFTER"];

/**
 * Bloco "Fotos do atendimento": Antes e Depois (até 4 de cada), com legenda opcional.
 * Quem pode coletar (permissions.canCollect) tira/escolhe e apaga; os outros só veem.
 */
export function OrderPhotos({
  orderId,
  canCollect,
  onLocked,
}: {
  orderId: string;
  canCollect: boolean;
  /** A OS foi concluída/cancelada por outra pessoa: o detalhe recarrega. */
  onLocked: () => void;
}) {
  const query = useApiQuery<PhotoList>(reportPaths.photos(orderId));
  const photos = query.data?.data ?? [];
  const max = query.data?.maxPerPhase ?? 4;

  return (
    <Panel>
      <div className="detail-panel-title">
        <h2>
          <Camera size={16} aria-hidden /> Fotos do atendimento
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
          <Loader2 size={16} className="spin" aria-hidden /> Carregando fotos…
        </div>
      ) : (
        <div className="pdf-photo-phases">
          {PHASES.map((phase) => (
            <PhaseBlock
              key={phase}
              orderId={orderId}
              phase={phase}
              photos={photos.filter((p) => p.phase === phase)}
              max={max}
              canCollect={canCollect}
              onChanged={query.reload}
              onLocked={onLocked}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}

/** Foto escolhida, já comprimida, esperando a legenda e o "Enviar". */
type Staged = { blob: Blob; previewUrl: string };

function PhaseBlock({
  orderId,
  phase,
  photos,
  max,
  canCollect,
  onChanged,
  onLocked,
}: {
  orderId: string;
  phase: PhotoPhase;
  photos: WorkOrderPhoto[];
  max: number;
  canCollect: boolean;
  onChanged: () => void;
  onLocked: () => void;
}) {
  const [staged, setStaged] = useState<Staged | null>(null);
  const [caption, setCaption] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const label = PHOTO_PHASE_LABELS[phase];
  const full = photos.length >= max;
  const id = `os-photo-${phase.toLowerCase()}`;

  // Libera a prévia local se a tela fechar com uma foto ainda não enviada.
  const stagedRef = useRef<Staged | null>(null);
  useEffect(() => {
    stagedRef.current = staged;
  }, [staged]);
  useEffect(
    () => () => {
      if (stagedRef.current) URL.revokeObjectURL(stagedRef.current.previewUrl);
    },
    [],
  );

  function clearStaged() {
    if (staged) URL.revokeObjectURL(staged.previewUrl);
    setStaged(null);
    setCaption("");
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Limpa o campo: escolher o mesmo arquivo de novo dispara o evento outra vez.
    event.target.value = "";
    if (!file) return;
    setError("");
    setPreparing(true);
    try {
      const blob = await compressPhoto(file);
      if (blob.size > MAX_UPLOAD_BYTES) {
        setError("Imagem grande demais (máximo 8 MB).");
        return;
      }
      if (staged) URL.revokeObjectURL(staged.previewUrl);
      setStaged({ blob, previewUrl: URL.createObjectURL(blob) });
    } catch {
      setError("Não foi possível ler esta imagem. Tente outra foto.");
    } finally {
      setPreparing(false);
    }
  }

  async function upload() {
    if (!staged) return;
    setUploading(true);
    setError("");
    try {
      await reportsApi.uploadPhoto(orderId, phase, caption, staged.blob);
      clearStaged();
      onChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? photoErrorMessage(err)
          : "Não foi possível enviar a foto. Tente de novo.",
      );
      if (err instanceof ApiError && err.code === "PHOTO_LIMIT") onChanged();
      if (err instanceof ApiError && err.code === "WORK_ORDER_LOCKED") onLocked();
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="pdf-photo-phase" aria-labelledby={`${id}-title`}>
      <header>
        <h3 id={`${id}-title`}>{label}</h3>
        <span className={`pdf-counter ${full ? "full" : ""}`}>
          {photos.length}/{max}
        </span>
      </header>
      {photos.length === 0 && !staged && (
        <p className="pdf-muted-line">
          {canCollect ? `Nenhuma foto de ${label.toLowerCase()} ainda.` : "Nenhuma foto."}
        </p>
      )}
      {photos.length > 0 && (
        <ul className="pdf-photo-grid">
          {photos.map((photo, index) => (
            <PhotoThumb
              key={photo.id}
              orderId={orderId}
              photo={photo}
              alt={photo.caption || `Foto de ${label.toLowerCase()} ${index + 1}`}
              canDelete={canCollect}
              onDeleted={onChanged}
              onLocked={onLocked}
            />
          ))}
        </ul>
      )}

      {staged && (
        <div className="pdf-staged">
          {/* eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) */}
          <img src={staged.previewUrl} alt="Prévia da foto escolhida" />
          <div>
            <label htmlFor={`${id}-caption`}>Legenda (opcional)</label>
            <input
              id={`${id}-caption`}
              className="form-input"
              maxLength={PHOTO_CAPTION_MAX}
              placeholder="Ex.: filtro sujo, peça trocada…"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
            <div className="pdf-staged-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={uploading}
                onClick={clearStaged}
              >
                <X size={16} aria-hidden /> Cancelar
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={uploading}
                onClick={() => void upload()}
              >
                <Upload size={16} aria-hidden /> {uploading ? "Enviando…" : "Enviar foto"}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="cad-notice danger" role="alert">
          {error}
        </div>
      )}

      {canCollect && !staged && !full && (
        <div className="pdf-photo-add">
          {/* Câmera direto (celular) e galeria/arquivo. O input fica escondido no rótulo. */}
          <label className={`btn-secondary ${preparing ? "is-busy" : ""}`}>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={preparing}
              onChange={(e) => void pick(e)}
            />
            <Camera size={16} aria-hidden /> {preparing ? "Preparando…" : "Tirar foto"}
          </label>
          <label className={`btn-secondary ${preparing ? "is-busy" : ""}`}>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/*"
              className="sr-only"
              disabled={preparing}
              onChange={(e) => void pick(e)}
            />
            <ImagePlus size={16} aria-hidden /> Da galeria
          </label>
        </div>
      )}
      {canCollect && full && !staged && (
        <p className="pdf-muted-line">Limite de {max} fotos. Apague uma para trocar.</p>
      )}
    </section>
  );
}

function PhotoThumb({
  orderId,
  photo,
  alt,
  canDelete,
  onDeleted,
  onLocked,
}: {
  orderId: string;
  photo: WorkOrderPhoto;
  alt: string;
  canDelete: boolean;
  onDeleted: () => void;
  onLocked: () => void;
}) {
  const image = useBlobUrl(reportPaths.photoFile(orderId, photo.id));
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setDeleting(true);
    setError("");
    try {
      await reportsApi.deletePhoto(orderId, photo.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? photoErrorMessage(err) : "Não foi possível apagar.");
      if (err instanceof ApiError && err.code === "WORK_ORDER_LOCKED") onLocked();
      setDeleting(false);
    }
  }

  return (
    <li className="pdf-photo">
      {image.url ? (
        // Toque na foto abre em tamanho real numa nova aba.
        <a href={image.url} target="_blank" rel="noopener noreferrer" title="Abrir a foto">
          {/* eslint-disable-next-line @next/next/no-img-element -- imagem local (blob:) */}
          <img src={image.url} alt={alt} />
        </a>
      ) : (
        <div className="pdf-photo-placeholder" role={image.failed ? "alert" : "status"}>
          {image.failed ? (
            <>
              <ImageIcon size={18} aria-hidden /> Não carregou
            </>
          ) : (
            <Loader2 size={18} className="spin" aria-label="Carregando foto" />
          )}
        </div>
      )}
      {photo.caption && <span className="pdf-photo-caption">{photo.caption}</span>}
      {canDelete &&
        (confirming ? (
          <div className="pdf-photo-confirm" role="group" aria-label="Apagar esta foto?">
            <span>Apagar?</span>
            <button
              type="button"
              className="btn-secondary"
              disabled={deleting}
              onClick={() => setConfirming(false)}
            >
              Não
            </button>
            <button
              type="button"
              className="btn-danger solid"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {deleting ? "…" : "Apagar"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="pdf-photo-delete"
            aria-label={`Apagar ${alt}`}
            title="Apagar foto"
            onClick={() => setConfirming(true)}
          >
            <Trash2 size={16} aria-hidden />
          </button>
        ))}
      {error && (
        <span className="cad-field-error" role="alert">
          {error}
        </span>
      )}
    </li>
  );
}
