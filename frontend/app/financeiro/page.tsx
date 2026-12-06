"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  CircleDollarSign,
  Download,
  Filter,
  Plus,
  Search,
  TrendingUp,
  Wallet,
  ReceiptText,
  Clock3,
} from "lucide-react";

type Transaction = {
  id: string;
  title: string;
  category: string;
  date: string;
  due: string;
  amount: number;
  type: "receita" | "despesa";
  status: "Recebido" | "Pago" | "Pendente" | "Atrasado";
  client?: string;
  os?: string;
};
const initial: Transaction[] = [
  {
    id: "FT-1024",
    title: "Manutenção preventiva",
    category: "Serviços",
    date: "28 nov",
    due: "28 nov",
    amount: 1850,
    type: "receita",
    status: "Recebido",
    client: "Hospital São Lucas",
    os: "OS-01482",
  },
  {
    id: "FT-1023",
    title: "Instalação elétrica",
    category: "Serviços",
    date: "27 nov",
    due: "30 nov",
    amount: 920,
    type: "receita",
    status: "Pendente",
    client: "Clínica Vida",
    os: "OS-01481",
  },
  {
    id: "DP-0521",
    title: "Compra de materiais",
    category: "Materiais",
    date: "27 nov",
    due: "29 nov",
    amount: 640,
    type: "despesa",
    status: "Pago",
    client: "Fornecedor Elétrica",
  },
  {
    id: "FT-1022",
    title: "Reparo de climatização",
    category: "Serviços",
    date: "25 nov",
    due: "25 nov",
    amount: 1250,
    type: "receita",
    status: "Atrasado",
    client: "Hotel Boa Viagem",
    os: "OS-01479",
  },
  {
    id: "DP-0520",
    title: "Combustível",
    category: "Operacional",
    date: "24 nov",
    due: "24 nov",
    amount: 380,
    type: "despesa",
    status: "Pago",
  },
  {
    id: "DP-0519",
    title: "Conta de energia",
    category: "Contas fixas",
    date: "22 nov",
    due: "05 dez",
    amount: 510,
    type: "despesa",
    status: "Pendente",
  },
  {
    id: "FT-1021",
    title: "Revisão de equipamento",
    category: "Serviços",
    date: "21 nov",
    due: "21 nov",
    amount: 780,
    type: "receita",
    status: "Recebido",
    client: "Laboratório Central",
    os: "OS-01480",
  },
  {
    id: "DP-0518",
    title: "Ferramentas e EPI",
    category: "Materiais",
    date: "19 nov",
    due: "19 nov",
    amount: 275,
    type: "despesa",
    status: "Pago",
  },
];
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export default function Financeiro() {
  const router = useRouter();
  const [transactions] = useState(initial);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("Todas");
  const revenue = transactions
    .filter((t) => t.type === "receita" && t.status === "Recebido")
    .reduce((s, t) => s + t.amount, 0);
  const expenses = transactions
    .filter((t) => t.type === "despesa" && t.status === "Pago")
    .reduce((s, t) => s + t.amount, 0);
  const pending = transactions
    .filter((t) => t.type === "receita" && t.status === "Pendente")
    .reduce((s, t) => s + t.amount, 0);
  const overdue = transactions
    .filter((t) => t.status === "Atrasado")
    .reduce((s, t) => s + t.amount, 0);
  const filtered = transactions.filter(
    (t) =>
      (filter === "Todas" || t.type === filter.toLowerCase()) &&
      [t.id, t.title, t.category, t.client || "", t.os || ""]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const statusTone = (s: string) =>
    s === "Recebido" || s === "Pago" ? "success" : s === "Atrasado" ? "danger" : "warning";
  return (
    <div className="finance-page">
      <header className="finance-heading">
        <div>
          <div className="finance-eyebrow">CONTROLE FINANCEIRO</div>
          <h1>Financeiro</h1>
          <p>Visão clara das entradas, saídas e compromissos.</p>
        </div>
        <div className="finance-actions">
          <button
            className="finance-secondary"
            onClick={() => alert("Exportação ficará disponível quando conectarmos os dados.")}
          >
            <Download size={16} /> Exportar
          </button>
          <button className="finance-primary" onClick={() => router.push("/financeiro/novo")}>
            <Plus size={17} /> Nova transação
          </button>
        </div>
      </header>
      <div className="finance-period">
        <CalendarDays size={16} />
        <span>Novembro 2026</span>
        <button aria-label="Alterar período">⌄</button>
        <small>Dados demonstrativos</small>
      </div>
      <section className="finance-kpis">
        <div className="finance-kpi">
          <div className="finance-kpi-icon blue">
            <Wallet size={17} />
          </div>
          <small>Receita recebida</small>
          <strong>{money(revenue)}</strong>
          <span className="finance-positive">
            <TrendingUp size={13} /> Recebimentos confirmados
          </span>
        </div>
        <div className="finance-kpi">
          <div className="finance-kpi-icon red">
            <ArrowDownLeft size={17} />
          </div>
          <small>Despesas pagas</small>
          <strong>{money(expenses)}</strong>
          <span className="finance-muted">Saídas confirmadas</span>
        </div>
        <div className="finance-kpi">
          <div className="finance-kpi-icon green">
            <CircleDollarSign size={17} />
          </div>
          <small>Saldo do período</small>
          <strong>{money(revenue - expenses)}</strong>
          <span className="finance-positive">Receita − despesas pagas</span>
        </div>
        <div className="finance-kpi">
          <div className="finance-kpi-icon amber">
            <Clock3 size={17} />
          </div>
          <small>A receber</small>
          <strong>{money(pending + overdue)}</strong>
          <span className="finance-warning">{money(overdue)} em atraso</span>
        </div>
      </section>
      <section className="finance-panels">
        <div className="finance-panel cash-panel">
          <div className="finance-panel-head">
            <div>
              <h2>Fluxo de caixa</h2>
              <p>Entradas e saídas — últimos 6 meses</p>
            </div>
            <span className="finance-pill">Visão mensal</span>
          </div>
          <div className="cash-chart">
            <div className="cash-ylabels">
              <span>8k</span>
              <span>6k</span>
              <span>4k</span>
              <span>2k</span>
              <span>0</span>
            </div>
            <div className="cash-bars">
              {[
                { m: "Jun", in: 5100, out: 3200 },
                { m: "Jul", in: 6200, out: 3800 },
                { m: "Ago", in: 5600, out: 4100 },
                { m: "Set", in: 7200, out: 3600 },
                { m: "Out", in: 6800, out: 4300 },
                { m: "Nov", in: 7900, out: 4500 },
              ].map((d) => (
                <div className="cash-month" key={d.m}>
                  <div className="cash-bar-pair">
                    <i className="cash-income" style={{ height: (d.in / 8000) * 100 + "%" }} />
                    <i className="cash-expense" style={{ height: (d.out / 8000) * 100 + "%" }} />
                  </div>
                  <small>{d.m}</small>
                </div>
              ))}
            </div>
          </div>
          <div className="cash-legend">
            <span>
              <i className="cash-income-dot" /> Entradas
            </span>
            <span>
              <i className="cash-expense-dot" /> Saídas
            </span>
          </div>
        </div>
        <div className="finance-panel pending-panel">
          <div className="finance-panel-head">
            <div>
              <h2>Contas a receber</h2>
              <p>Valores que ainda aguardam</p>
            </div>
            <ReceiptText size={18} />
          </div>
          <div className="pending-total">
            {money(pending + overdue)}
            <small>em aberto</small>
          </div>
          <div className="pending-line">
            <span>
              <i className="pending-dot warning-dot" />
              Pendentes
            </span>
            <b>{money(pending)}</b>
          </div>
          <div className="pending-line">
            <span>
              <i className="pending-dot danger-dot" />
              Atrasadas
            </span>
            <b>{money(overdue)}</b>
          </div>
          <button className="finance-view-link" onClick={() => setFilter("Receita")}>
            Ver recebimentos <ArrowUpRight size={15} />
          </button>
        </div>
      </section>
      <section className="finance-panel transaction-panel">
        <div className="finance-panel-head">
          <div>
            <h2>Movimentações</h2>
            <p>Histórico de receitas e despesas</p>
          </div>
          <button className="finance-secondary compact" onClick={() => setFilter("Todas")}>
            <Filter size={15} /> Limpar filtros
          </button>
        </div>
        <div className="transaction-toolbar">
          <div className="finance-search">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar transação, cliente ou categoria..."
            />
          </div>
          <div className="finance-filter-tabs">
            {["Todas", "Receita", "Despesa"].map((t) => (
              <button
                key={t}
                className={filter === t ? "selected" : ""}
                onClick={() => setFilter(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="finance-table-wrap">
          <table className="finance-table">
            <thead>
              <tr>
                <th>DESCRIÇÃO</th>
                <th>CATEGORIA</th>
                <th>DATA</th>
                <th>VENCIMENTO</th>
                <th>STATUS</th>
                <th className="amount-col">VALOR</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div className="transaction-name">
                      <span className={t.type === "receita" ? "income-symbol" : "expense-symbol"}>
                        {t.type === "receita" ? (
                          <ArrowDownLeft size={15} />
                        ) : (
                          <ArrowUpRight size={15} />
                        )}
                      </span>
                      <div>
                        <b>{t.title}</b>
                        <small>
                          {t.client || t.id}
                          {t.os ? " · " + t.os : ""}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td>{t.category}</td>
                  <td>{t.date}</td>
                  <td>{t.due}</td>
                  <td>
                    <span className={"finance-status " + statusTone(t.status)}>{t.status}</span>
                  </td>
                  <td
                    className={
                      "amount-col " + (t.type === "receita" ? "amount-income" : "amount-expense")
                    }
                  >
                    {t.type === "receita" ? "+" : "−"} {money(t.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="finance-empty">Nenhuma movimentação encontrada.</div>
          )}
        </div>
      </section>
      <p className="finance-demo-note">
        * Informações e valores são fictícios para demonstração. As movimentações ainda não são
        salvas em banco de dados.
      </p>
    </div>
  );
}
