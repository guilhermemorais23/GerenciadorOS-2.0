"use client";

/**
 * Gráficos dos Relatórios, feitos à mão (SVG + HTML, sem biblioteca), seguindo o guia de
 * visualização da equipe:
 * - um eixo só; linhas de 2 px; grade fina e discreta; nada de número em todo ponto;
 * - cores por papel (variáveis --grafico-* de tema-cores.css, par escuro/claro validado
 *   para daltonismo): série 1 azul, série 2 laranja; o texto usa sempre as cores de texto;
 * - legenda sempre que há 2 séries; dica (tooltip) no mouse, no toque e no teclado;
 * - tabela com todos os números ("Ver tabela"), para quem não lê cor nem gráfico.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { axisLabelIndexes, formatBucketLabel, formatBucketLong, niceTicks } from "@/lib/relatorios";

/* ----------------------------------------------------------------------------------------
 * Volume de OS por dia/mês: duas linhas (abertas x concluídas) no mesmo eixo
 * -------------------------------------------------------------------------------------- */

type VolumePoint = { key: string; opened: number; completed: number };

const HEIGHT = 220;
/** Margens do desenho: espaço para os números do eixo Y (esquerda) e as datas (embaixo). */
const PAD = { top: 12, right: 14, bottom: 26, left: 34 };

/** Largura real do quadro (o SVG é desenhado no tamanho certo: linha e ponto não deformam). */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // O estado só muda no retorno do observador (nada de setState direto no efeito).
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setWidth(Math.round(w));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

export function VolumeChart({
  points,
  bucket,
}: {
  points: VolumePoint[];
  bucket: "day" | "month";
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const max = Math.max(0, ...points.map((p) => Math.max(p.opened, p.completed)));
  const ticks = niceTicks(max);
  const top = ticks.at(-1) ?? 1;
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const n = points.length;
  // Um ponto só fica no meio; vários se espalham de ponta a ponta.
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const path = (pick: (p: VolumePoint) => number) =>
    points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(pick(p)).toFixed(1)}`).join("");
  const labels = axisLabelIndexes(n, width < 420 ? 4 : 7);
  const shown = active !== null && active < n ? active : null;
  const current = shown !== null ? points[shown] : null;

  /** Ponto mais perto do dedo/mouse (a área de toque é a coluna inteira, não só o ponto). */
  function onPointer(event: PointerEvent<SVGRectElement>) {
    if (n === 0 || plotW <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const rel = (event.clientX - box.left) / Math.max(1, box.width);
    setActive(n <= 1 ? 0 : Math.min(n - 1, Math.max(0, Math.round(rel * (n - 1)))));
  }

  /** Teclado: setas andam pelos pontos; Home/End vão ao começo/fim; Esc fecha a dica. */
  function onKey(event: KeyboardEvent<SVGSVGElement>) {
    if (n === 0) return;
    const now = shown ?? -1;
    const next =
      event.key === "ArrowRight"
        ? Math.min(n - 1, now + 1)
        : event.key === "ArrowLeft"
          ? Math.max(0, now <= 0 ? 0 : now - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? n - 1
              : null;
    if (event.key === "Escape") setActive(null);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  }

  // A dica fica do lado do ponto que tem mais espaço (não sai do quadro no celular).
  const tipLeft = shown !== null ? x(shown) : 0;
  const tipOnLeft = tipLeft > width / 2;

  return (
    <div className="rel-chart" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Gráfico de OS abertas e concluídas por ${bucket === "day" ? "dia" : "mês"}. Use as setas para ver cada ponto.`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          {/* Grade horizontal fina e números do eixo Y. */}
          {ticks.map((t) => (
            <g key={t}>
              <line
                className={t === 0 ? "rel-axis" : "rel-gridline"}
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={y(t)}
                y2={y(t)}
              />
              <text className="rel-tick" x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {t}
              </text>
            </g>
          ))}
          {/* Datas do eixo X (só algumas, espalhadas). */}
          {labels.map((i) => (
            <text
              key={i}
              className="rel-tick"
              x={x(i)}
              y={HEIGHT - 8}
              textAnchor={n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle"}
            >
              {formatBucketLabel(points[i]!.key, bucket)}
            </text>
          ))}
          {/* Linha-guia vertical no ponto escolhido. */}
          {shown !== null && (
            <line
              className="rel-crosshair"
              x1={x(shown)}
              x2={x(shown)}
              y1={PAD.top}
              y2={PAD.top + plotH}
            />
          )}
          {n > 1 && (
            <>
              <path className="rel-line serie-1" d={path((p) => p.opened)} />
              <path className="rel-line serie-2" d={path((p) => p.completed)} />
            </>
          )}
          {/* Pontos: sempre no gráfico de um ponto só; nos outros, só o escolhido. */}
          {points.map((p, i) =>
            n <= 1 || i === shown ? (
              <g key={p.key}>
                <circle className="rel-dot serie-1" cx={x(i)} cy={y(p.opened)} r={4.5} />
                <circle className="rel-dot serie-2" cx={x(i)} cy={y(p.completed)} r={4.5} />
              </g>
            ) : null,
          )}
          {/* Área de toque: o quadro inteiro (escolhe o ponto mais perto). */}
          <rect
            className="rel-hit"
            x={PAD.left - 6}
            y={0}
            width={plotW + 12}
            height={HEIGHT}
            onPointerMove={onPointer}
            onPointerDown={onPointer}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") setActive(null);
            }}
          />
        </svg>
      )}
      {current && shown !== null && (
        <div
          className="rel-tooltip"
          role="status"
          style={
            tipOnLeft
              ? { right: Math.max(4, width - tipLeft + 12), top: PAD.top }
              : { left: tipLeft + 12, top: PAD.top }
          }
        >
          <b>{formatBucketLong(current.key, bucket)}</b>
          <span>
            <i className="rel-key serie-1" aria-hidden />
            <strong>{current.opened}</strong> abertas
          </span>
          <span>
            <i className="rel-key serie-2" aria-hidden />
            <strong>{current.completed}</strong> concluídas
          </span>
        </div>
      )}
    </div>
  );
}

/** Legenda das duas séries (o texto fica na cor do texto; a cor vai só no traço). */
export function SeriesLegend({ items }: { items: { label: string; serie: 1 | 2 }[] }) {
  return (
    <ul className="rel-legend">
      {items.map((item) => (
        <li key={item.label}>
          <i className={`rel-key serie-${item.serie}`} aria-hidden />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/* ----------------------------------------------------------------------------------------
 * Barras horizontais em ranking (status, serviços, técnicos, equipamentos)
 * -------------------------------------------------------------------------------------- */

export type BarRow = {
  key: string;
  /** Nome da linha (serviço, técnico...). */
  label: string;
  /** Linha de apoio embaixo do nome (cliente, tempo médio...). */
  sub?: string;
  /** Valor que define o tamanho da barra. */
  value: number;
  /** Texto do valor na ponta (um número só). */
  valueText: string;
  /** Texto completo para leitor de tela e dica do mouse. */
  title?: string;
};

/**
 * Uma série só = uma cor só (série 1) em todas as barras; o tamanho já mostra quem é maior.
 * O valor fica escrito ao lado de cada barra, então a dica do mouse é só um reforço.
 */
export function BarList({ rows, label }: { rows: BarRow[]; label: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <ul className="rel-bars" aria-label={label}>
      {rows.map((row) => (
        <li key={row.key} title={row.title}>
          <div className="rel-bars-head">
            <span className="rel-bars-label">
              <b>{row.label}</b>
              {row.sub && <small>{row.sub}</small>}
            </span>
            <span className="rel-bars-value">{row.valueText}</span>
          </div>
          <div className="rel-bars-track" aria-hidden>
            <div style={{ width: `${max > 0 ? Math.max(1.5, (row.value / max) * 100) : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ----------------------------------------------------------------------------------------
 * Barra dividida em duas partes (recebido x a receber)
 * -------------------------------------------------------------------------------------- */

export function SplitBar({
  parts,
  label,
}: {
  parts: { label: string; value: number; serie: 1 | 2 }[];
  label: string;
}) {
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  return (
    <div className="rel-split" role="img" aria-label={label}>
      {total > 0 &&
        parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <div
              key={p.label}
              className={`serie-${p.serie}`}
              style={{ flexGrow: p.value }}
              title={p.label}
            />
          ))}
    </div>
  );
}
