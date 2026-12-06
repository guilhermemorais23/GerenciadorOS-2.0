"use client";
import { useState } from "react";
import {
  CalendarDays,
  Download,
  ClipboardList,
  TrendingUp,
  Clock,
  Users,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import { PageHeader, SecondaryButton, Panel } from "@/components/ui";
const months = [
  { m: "Jul", os: 34, rev: 18 },
  { m: "Ago", os: 41, rev: 24 },
  { m: "Set", os: 38, rev: 21 },
  { m: "Out", os: 52, rev: 30 },
  { m: "Nov", os: 48, rev: 28 },
  { m: "Dez", os: 61, rev: 36 },
];
const tech = [
  { name: "Marcos Lima", done: 42, pct: 88 },
  { name: "Pedro Alves", done: 36, pct: 75 },
  { name: "Carlos Souza", done: 29, pct: 61 },
  { name: "André Costa", done: 24, pct: 50 },
];
const services = [
  { name: "Manutenção preventiva", qty: 58, pct: 86 },
  { name: "Instalação", qty: 34, pct: 58 },
  { name: "Reparo", qty: 27, pct: 43 },
  { name: "Diagnóstico", qty: 19, pct: 32 },
];
export default function ReportsPage() {
  const [period, setPeriod] = useState("Últimos 6 meses");
  const max = Math.max(...months.map((x) => x.os));
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="INDICADORES E DESEMPENHO"
        title="Relatórios"
        description="Acompanhe resultados, volume de serviços e produtividade da equipe."
        actions={
          <SecondaryButton
            onClick={() => {
              // Exporta os dados demonstrativos do gráfico em CSV (separador ";" e BOM
              // para o Excel abrir acentos corretamente).
              const data = [
                ["Mês", "OS", "Receita estimada"],
                ...months.map((m) => [m.m, m.os, m.rev]),
              ];
              const csv = data
                .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";"))
                .join("\n");
              const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "relatorio-operacional-demo.csv";
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download size={16} /> Exportar CSV
          </SecondaryButton>
        }
      />
      <div className="report-filterbar">
        <CalendarDays size={16} />
        <label>Período</label>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          disabled
          title="Filtros serão ligados aos dados reais na próxima etapa"
        >
          <option>Últimos 6 meses</option>
          <option>Este mês</option>
          <option>Últimos 30 dias</option>
          <option>Este ano</option>
        </select>
        <span title="Os dados são fictícios e não mudam com o período selecionado">
          Dados demonstrativos · período ilustrativo
        </span>
      </div>
      <div className="report-kpis">
        <div>
          <span className="report-icon blue">
            <ClipboardList />
          </span>
          <small>OS realizadas</small>
          <strong>224</strong>
          <span className="report-trend up">
            <ArrowUpRight /> 12,8% <small>vs. período anterior</small>
          </span>
        </div>
        <div>
          <span className="report-icon green">
            <TrendingUp />
          </span>
          <small>Receita estimada</small>
          <strong>R$ 48.650</strong>
          <span className="report-trend up">
            <ArrowUpRight /> 8,4% <small>vs. período anterior</small>
          </span>
        </div>
        <div>
          <span className="report-icon amber">
            <Clock />
          </span>
          <small>Tempo médio por OS</small>
          <strong>2h 18min</strong>
          <span className="report-trend down">
            <ArrowDownRight /> 6,2% <small>tempo menor</small>
          </span>
        </div>
        <div>
          <span className="report-icon purple">
            <Users />
          </span>
          <small>Taxa de conclusão</small>
          <strong>94,6%</strong>
          <span className="report-trend up">
            <ArrowUpRight /> 3,1% <small>vs. período anterior</small>
          </span>
        </div>
      </div>
      <div className="report-charts-grid">
        <Panel title="Volume de OS" subtitle="Ordens de serviço concluídas por mês">
          <div className="report-chart">
            <div className="report-chart-labels">
              <span>60</span>
              <span>45</span>
              <span>30</span>
              <span>15</span>
              <span>0</span>
            </div>
            <div className="report-bars-area">
              <div className="report-grid-lines">
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              {months.map((m) => (
                <div className="report-bar-group" key={m.m}>
                  <div
                    className="report-bar"
                    style={{ height: (m.os / max) * 100 + "%" }}
                    title={m.os + " OS"}
                  >
                    <span>{m.os}</span>
                  </div>
                  <small>{m.m}</small>
                </div>
              ))}
            </div>
          </div>
        </Panel>
        <Panel title="Serviços mais realizados" subtitle="Distribuição por tipo de serviço">
          <div className="report-services-list">
            {services.map((s) => (
              <div key={s.name} className="report-service-item">
                <div className="report-service-head">
                  <b>{s.name}</b>
                  <span>{s.qty} OS</span>
                </div>
                <div className="report-progress-track">
                  <div style={{ width: s.pct + "%" }} />
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <div className="report-lower-grid">
        <Panel title="Produtividade por técnico" subtitle="OS concluídas no período">
          <div className="report-tech-list">
            {tech.map((t) => (
              <div className="report-tech-row" key={t.name}>
                <div className="report-avatar">
                  {t.name
                    .split(" ")
                    .map((x) => x[0])
                    .slice(0, 2)
                    .join("")}
                </div>
                <div className="report-tech-main">
                  <div>
                    <b>{t.name}</b>
                    <span>{t.done} OS</span>
                  </div>
                  <div className="report-progress-track">
                    <div style={{ width: t.pct + "%" }} />
                  </div>
                </div>
                <small>{t.pct}%</small>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Status das OS" subtitle="Distribuição atual do fluxo">
          <div className="report-status-summary">
            <div>
              <i className="status-dot done" />
              <span>Concluídas</span>
              <b>142</b>
            </div>
            <div>
              <i className="status-dot doing" />
              <span>Em andamento</span>
              <b>38</b>
            </div>
            <div>
              <i className="status-dot waiting" />
              <span>Aguardando</span>
              <b>26</b>
            </div>
            <div>
              <i className="status-dot late" />
              <span>Atrasadas</span>
              <b>18</b>
            </div>
          </div>
          <div className="report-status-stacked">
            <div className="done" style={{ width: "63%" }} />
            <div className="doing" style={{ width: "17%" }} />
            <div className="waiting" style={{ width: "12%" }} />
            <div className="late" style={{ width: "8%" }} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
