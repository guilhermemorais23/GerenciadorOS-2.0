"use client";

/**
 * /relatorios — números reais da empresa no período (GET /api/v1/analytics/overview).
 * - Seletor de período no topo (um só, vale para todos os blocos): 7, 30, 90 dias, este mês,
 *   mês passado ou duas datas. Padrão: últimos 30 dias. As datas vão como dia local + o fuso
 *   do navegador, para "hoje" ser o mesmo hoje da pessoa.
 * - Cada bloco tem "Exportar CSV" (Excel em português) com os números do bloco.
 * - Técnico não chega aqui: o menu e a rota exigem reports:read (lib/navigation.ts).
 */
import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  Download,
  FileSignature,
  Loader2,
  ReceiptText,
  RefreshCw,
} from "lucide-react";
import { PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import { STATUS_LABELS } from "@/lib/ordens";
import {
  DEFAULT_PERIOD,
  PERIOD_OPTIONS,
  analyticsPath,
  buildCsv,
  csvFileName,
  formatBucketLong,
  formatHoursMinutes,
  formatNumberBR,
  formatRangeBR,
  isEmptyOverview,
  percent,
  presetRange,
  reportCsvRows,
  utcOffsetMinutes,
  validateRange,
  type AnalyticsOverview,
  type DayRange,
  type PeriodPreset,
  type ReportBlock,
} from "@/lib/relatorios";
import { useApiQuery } from "@/lib/use-api";
import { BarList, SeriesLegend, SplitBar, VolumeChart } from "./_components/graficos";

/** Baixa o CSV do bloco (o arquivo é montado no navegador, sem nova chamada à API). */
function downloadCsv(block: ReportBlock, data: AnalyticsOverview, range: DayRange) {
  const blob = new Blob([buildCsv(reportCsvRows(block, data))], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = csvFileName(block, range);
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Dá tempo do navegador começar o download antes de liberar o endereço.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReportsPage() {
  const { state, can } = useAuth();
  const session = state.status === "authenticated" ? state.session : null;
  const isBasic = session?.kind === "organization" && session.plan === "BASIC";

  const [preset, setPreset] = useState<PeriodPreset>(DEFAULT_PERIOD);
  // Período personalizado: o que está nos campos (rascunho) e o que foi aplicado.
  const [draft, setDraft] = useState<DayRange>(() => presetRange("custom", new Date()));
  const [applied, setApplied] = useState<DayRange>(draft);
  const [rangeError, setRangeError] = useState("");

  // Calculado a cada desenho a partir de hoje: o caminho da API só muda quando o dia muda.
  const range = preset === "custom" ? applied : presetRange(preset, new Date());
  const offset = utcOffsetMinutes(new Date());
  const query = useApiQuery<AnalyticsOverview>(analyticsPath(range, offset));
  const data = query.data;

  function applyCustom(event: FormEvent) {
    event.preventDefault();
    const problem = validateRange(draft);
    setRangeError(problem ?? "");
    if (!problem) setApplied(draft);
  }

  return (
    <div className="os-page rel-page">
      <PageHeader
        eyebrow="INDICADORES E DESEMPENHO"
        title="Relatórios"
        description="Volume de OS, serviços, equipe e faturamento no período escolhido."
      />

      {/* Filtro único, acima de todos os blocos. */}
      <form className="rel-filterbar" onSubmit={applyCustom}>
        <label className="rel-period">
          <CalendarDays size={16} aria-hidden />
          <span className="sr-only">Período</span>
          <select
            aria-label="Período"
            value={preset}
            onChange={(e) => {
              setPreset(e.target.value as PeriodPreset);
              setRangeError("");
            }}
          >
            {PERIOD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {preset === "custom" && (
          <div className="rel-custom">
            <label>
              De
              <input
                type="date"
                className="form-input"
                value={draft.from}
                min="2000-01-01"
                max="2100-12-31"
                onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
              />
            </label>
            <label>
              Até
              <input
                type="date"
                className="form-input"
                value={draft.to}
                min="2000-01-01"
                max="2100-12-31"
                onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
              />
            </label>
            <button type="submit" className="btn-primary">
              Aplicar
            </button>
          </div>
        )}
        <span className="rel-range" aria-live="polite">
          {formatRangeBR(range)}
          {query.loading && data && <Loader2 size={14} className="spin" aria-label="Atualizando" />}
        </span>
        {rangeError && (
          <span className="cad-field-error rel-range-error" role="alert">
            {rangeError}
          </span>
        )}
      </form>

      {query.error ? (
        <div className="cad-state" role="alert">
          <b>Não foi possível carregar os relatórios.</b>
          <p>{query.error.message}</p>
          <button type="button" className="btn-secondary" onClick={query.reload}>
            <RefreshCw size={15} /> Tentar de novo
          </button>
        </div>
      ) : !data ? (
        <div className="cad-state" role="status">
          <Loader2 size={22} className="spin" />
          <span>Carregando relatórios…</span>
        </div>
      ) : (
        // Numa nova busca, mantém o relatório anterior meio apagado (sem "piscar").
        <div
          className={query.loading ? "rel-body cad-loading-overlay" : "rel-body"}
          aria-busy={query.loading}
        >
          {data.truncated && (
            <div className="cad-notice warning" role="status">
              <AlertTriangle size={15} aria-hidden /> O período tem muitos registros e alguns
              números podem estar incompletos. Escolha um período menor para ver tudo.
            </div>
          )}
          {isEmptyOverview(data) && (
            <div className="os-empty rel-empty" role="status">
              <BarChart3 size={26} />
              <b>Nenhuma OS neste período</b>
              <span>Escolha outro período para ver os números.</span>
            </div>
          )}
          <Report
            data={data}
            range={range}
            isBasic={isBasic}
            canContracts={can("contracts:read")}
          />
        </div>
      )}
    </div>
  );
}

/** "1 cobrança", "3 cobranças". */
const chargeCount = (n: number) => `${formatNumberBR(n)} ${n === 1 ? "cobrança" : "cobranças"}`;

/** Todos os blocos do relatório. */
function Report({
  data,
  range,
  isBasic,
  canContracts,
}: {
  data: AnalyticsOverview;
  range: DayRange;
  isBasic: boolean;
  canContracts: boolean;
}) {
  const exportButton = (block: ReportBlock, what: string) => (
    <button
      type="button"
      className="btn-secondary rel-export"
      onClick={() => downloadCsv(block, data, range)}
      aria-label={`Exportar CSV de ${what}`}
    >
      <Download size={15} aria-hidden /> CSV
    </button>
  );
  const statusTotal = data.statuses.reduce((sum, s) => sum + s.count, 0);
  const revenueTotal = data.revenue.receivedCents + data.revenue.receivableCents;
  const bucketWord = data.period.bucket === "day" ? "dia" : "mês";

  return (
    <>
      {/* Números principais do período. */}
      <section className="rel-kpis" aria-label="Resumo do período">
        <Kpi
          icon={<ClipboardList />}
          label="OS abertas"
          value={formatNumberBR(data.totals.opened)}
        />
        <Kpi
          icon={<CheckCircle2 />}
          label="OS concluídas"
          value={formatNumberBR(data.totals.completed)}
        />
        <Kpi
          icon={<CircleDollarSign />}
          label="Recebido"
          value={formatMoney(data.revenue.receivedCents)}
          note={`${data.revenue.receivedCount} ${data.revenue.receivedCount === 1 ? "baixa" : "baixas"} no período`}
        />
        <Kpi
          icon={<ReceiptText />}
          label="Ticket médio"
          value={formatMoney(data.ticket.averageCents)}
          note={`${data.ticket.count} ${data.ticket.count === 1 ? "venda paga" : "vendas pagas"}`}
        />
      </section>

      <div className="rel-grid">
        <Block
          wide
          title="Volume de OS"
          subtitle={`Abertas e concluídas por ${bucketWord}`}
          action={exportButton("volume", "volume de OS")}
        >
          <SeriesLegend
            items={[
              { label: `Abertas (${formatNumberBR(data.totals.opened)})`, serie: 1 },
              { label: `Concluídas (${formatNumberBR(data.totals.completed)})`, serie: 2 },
            ]}
          />
          <VolumeChart points={data.volume} bucket={data.period.bucket} />
          <details className="rel-table">
            <summary>Ver tabela</summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{data.period.bucket === "day" ? "Dia" : "Mês"}</th>
                    <th>Abertas</th>
                    <th>Concluídas</th>
                  </tr>
                </thead>
                <tbody>
                  {data.volume.map((v) => (
                    <tr key={v.key}>
                      <td>{formatBucketLong(v.key, data.period.bucket)}</td>
                      <td>{v.opened}</td>
                      <td>{v.completed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Block>

        <Block
          title="Status das OS"
          subtitle="OS abertas no período, pela situação de hoje"
          action={exportButton("status", "status das OS")}
        >
          {data.statuses.length === 0 ? (
            <Empty text="Nenhuma OS aberta no período." />
          ) : (
            <BarList
              label="OS por status"
              rows={data.statuses.map((s) => ({
                key: s.status,
                label: STATUS_LABELS[s.status] ?? s.status,
                value: s.count,
                valueText: formatNumberBR(s.count),
                title: `${STATUS_LABELS[s.status] ?? s.status}: ${s.count} OS (${percent(s.count, statusTotal)}%)`,
              }))}
            />
          )}
        </Block>

        <Block
          title="Serviços mais realizados"
          subtitle="Nas OS concluídas no período (quantidade e valor)"
          action={exportButton("servicos", "serviços")}
        >
          {data.services.length === 0 ? (
            <Empty text="Nenhum serviço em OS concluída no período." />
          ) : (
            <BarList
              label="Serviços por quantidade"
              rows={data.services.map((s) => ({
                key: s.name,
                label: s.name,
                sub: formatMoney(s.totalCents),
                value: s.quantity,
                valueText: formatNumberBR(s.quantity),
                title: `${s.name}: ${formatNumberBR(s.quantity)} · ${formatMoney(s.totalCents)}`,
              }))}
            />
          )}
        </Block>

        <Block
          title="Produtividade por técnico"
          subtitle="OS concluídas e tempo médio (do início à conclusão)"
          action={isBasic ? undefined : exportButton("tecnicos", "produtividade por técnico")}
        >
          {isBasic ? (
            <Empty text="Disponível no plano Equipe, que tem técnicos com acesso ao sistema." />
          ) : data.technicians.length === 0 ? (
            <Empty text="Nenhuma OS concluída por técnico no período." />
          ) : (
            <BarList
              label="OS concluídas por técnico"
              rows={data.technicians.map((t) => ({
                key: t.name,
                label: t.name,
                sub: `Tempo médio ${formatHoursMinutes(t.averageMinutes)}`,
                value: t.completed,
                valueText: `${t.completed} OS`,
                title: `${t.name}: ${t.completed} OS · tempo médio ${formatHoursMinutes(t.averageMinutes)}`,
              }))}
            />
          )}
        </Block>

        <Block
          title="Faturamento"
          subtitle="Cobranças pagas no período x em aberto com vencimento no período"
          action={exportButton("faturamento", "faturamento")}
        >
          <div className="rel-money">
            <div>
              <span>
                <i className="rel-key serie-1" aria-hidden /> Recebido
              </span>
              <b>{formatMoney(data.revenue.receivedCents)}</b>
              <small>
                {chargeCount(data.revenue.receivedCount)} ·{" "}
                {percent(data.revenue.receivedCents, revenueTotal)}%
              </small>
            </div>
            <div>
              <span>
                <i className="rel-key serie-2" aria-hidden /> A receber
              </span>
              <b>{formatMoney(data.revenue.receivableCents)}</b>
              <small>
                {chargeCount(data.revenue.receivableCount)} ·{" "}
                {percent(data.revenue.receivableCents, revenueTotal)}%
              </small>
            </div>
            <div>
              <span>
                <AlertTriangle size={14} aria-hidden /> Inadimplência
              </span>
              <b>{formatMoney(data.revenue.overdueCents)}</b>
              <small>
                {chargeCount(data.revenue.overdueCount)} · parte do a receber que já venceu
              </small>
            </div>
          </div>
          <SplitBar
            label={`Recebido ${formatMoney(data.revenue.receivedCents)}, a receber ${formatMoney(data.revenue.receivableCents)}`}
            parts={[
              { label: "Recebido", value: data.revenue.receivedCents, serie: 1 },
              { label: "A receber", value: data.revenue.receivableCents, serie: 2 },
            ]}
          />
          <p className="rel-note">
            Ticket médio <b>{formatMoney(data.ticket.averageCents)}</b> em {data.ticket.count}{" "}
            {data.ticket.count === 1 ? "venda paga" : "vendas pagas"} no período.{" "}
            <Link href="/financeiro">Abrir o Financeiro</Link>
          </p>
        </Block>

        <Block
          title="Equipamentos com mais OS"
          subtitle="OS abertas no período por equipamento"
          action={exportButton("equipamentos", "equipamentos")}
        >
          {data.equipment.length === 0 ? (
            <Empty text="Nenhuma OS com equipamento no período." />
          ) : (
            <BarList
              label="OS por equipamento"
              rows={data.equipment.map((e) => ({
                key: e.id,
                label: `${e.code} · ${e.name}`,
                sub: e.customerName,
                value: e.workOrders,
                valueText: `${e.workOrders} OS`,
              }))}
            />
          )}
        </Block>

        <Block
          title="Contratos"
          subtitle="Situação de hoje (não depende do período)"
          action={exportButton("contratos", "contratos")}
        >
          <div className="rel-money rel-contracts">
            <div>
              <span>
                <FileSignature size={14} aria-hidden /> Ativos
              </span>
              <b>{formatNumberBR(data.contracts.active)}</b>
            </div>
            <div>
              <span>
                <AlertTriangle size={14} aria-hidden /> Vencendo em 30 dias
              </span>
              <b>{formatNumberBR(data.contracts.expiring)}</b>
            </div>
            <div>
              <span>
                <CircleDollarSign size={14} aria-hidden /> Mensalidades
              </span>
              <b>{formatMoney(data.contracts.monthlyCents)}</b>
            </div>
          </div>
          {canContracts && (
            <p className="rel-note">
              <Link href="/contratos">Ver contratos</Link>
            </p>
          )}
        </Block>
      </div>
    </>
  );
}

function Kpi({
  icon,
  label,
  value,
  note,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="rel-kpi">
      <span className="rel-kpi-icon" aria-hidden>
        {icon}
      </span>
      <small>{label}</small>
      <strong>{value}</strong>
      {note && <em>{note}</em>}
    </div>
  );
}

function Block({
  title,
  subtitle,
  action,
  wide,
  children,
}: {
  title: string;
  subtitle: string;
  action?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`panel rel-block ${wide ? "wide" : ""}`}>
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rel-block-empty">{text}</p>;
}
