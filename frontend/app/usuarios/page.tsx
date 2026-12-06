"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Users,
  UserPlus,
  ShieldCheck,
  Shield,
  Clock,
  Search,
  MoreHorizontal,
  Mail,
  CheckCircle2,
  LockKeyhole,
} from "lucide-react";
type U = {
  name: string;
  email: string;
  role: string;
  status: "Ativo" | "Pendente" | "Inativo";
  last: string;
};
const seed: U[] = [
  {
    name: "Guilherme Morais",
    email: "guilherme@techmanutencao.com",
    role: "Administrador",
    status: "Ativo",
    last: "Agora",
  },
  {
    name: "Carlos Silva",
    email: "carlos@techmanutencao.com",
    role: "Técnico",
    status: "Ativo",
    last: "Hoje, 13:42",
  },
  {
    name: "Mariana Costa",
    email: "mariana@techmanutencao.com",
    role: "Técnico",
    status: "Ativo",
    last: "Hoje, 12:18",
  },
  {
    name: "Rafael Gomes",
    email: "rafael@techmanutencao.com",
    role: "Supervisor",
    status: "Ativo",
    last: "Ontem, 18:05",
  },
  {
    name: "Ana Oliveira",
    email: "ana@techmanutencao.com",
    role: "Financeiro",
    status: "Pendente",
    last: "Convite enviado",
  },
  {
    name: "João Pereira",
    email: "joao@techmanutencao.com",
    role: "Técnico",
    status: "Inativo",
    last: "12 nov, 09:30",
  },
];
export default function UsersPage() {
  const router = useRouter();
  const [users] = useState(seed),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("Todos");
  const shown = useMemo(
    () =>
      users.filter(
        (u) =>
          (filter === "Todos" || u.status === filter) &&
          [u.name, u.email, u.role].join(" ").toLowerCase().includes(search.toLowerCase()),
      ),
    [users, filter, search],
  );
  const active = users.filter((u) => u.status === "Ativo").length,
    pending = users.filter((u) => u.status === "Pendente").length;
  return (
    <div className="users-page">
      <header className="users-heading">
        <div>
          <div className="users-eyebrow">CONFIGURAÇÕES / ACESSO</div>
          <h1>Usuários e permissões</h1>
          <p>Controle quem acessa o sistema e o que cada pessoa pode fazer.</p>
        </div>
        <button className="users-primary" onClick={() => router.push("/usuarios/novo")}>
          <UserPlus size={17} /> Convidar usuário
        </button>
      </header>
      <section className="users-kpis">
        <article>
          <span className="users-kpi-icon blue">
            <Users size={17} />
          </span>
          <small>Total de usuários</small>
          <b>{users.length}</b>
          <em>Usuários cadastrados</em>
        </article>
        <article>
          <span className="users-kpi-icon green">
            <CheckCircle2 size={17} />
          </span>
          <small>Usuários ativos</small>
          <b>{active}</b>
          <em>Com acesso liberado</em>
        </article>
        <article>
          <span className="users-kpi-icon amber">
            <Mail size={17} />
          </span>
          <small>Convites pendentes</small>
          <b>{pending}</b>
          <em>Aguardando ativação</em>
        </article>
        <article>
          <span className="users-kpi-icon purple">
            <ShieldCheck size={17} />
          </span>
          <small>Perfis de acesso</small>
          <b>4</b>
          <em>Permissões por função</em>
        </article>
      </section>
      <section className="users-panel">
        <div className="users-panel-head">
          <div>
            <h2>Equipe e acessos</h2>
            <p>Gerencie membros, função e status de acesso.</p>
          </div>
          <button className="users-filter-reset" onClick={() => setFilter("Todos")}>
            Limpar filtros
          </button>
        </div>
        <div className="users-toolbar">
          <div className="users-search">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, e-mail ou função"
            />
          </div>
          <div className="users-tabs">
            {["Todos", "Ativo", "Pendente", "Inativo"].map((t) => (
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
        <div className="users-table-scroll">
          <table className="users-table">
            <thead>
              <tr>
                <th>USUÁRIO</th>
                <th>FUNÇÃO</th>
                <th>STATUS</th>
                <th>ÚLTIMO ACESSO</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.email}>
                  <td>
                    <div className="users-person">
                      <span className="users-avatar">
                        {u.name
                          .split(" ")
                          .map((x) => x[0])
                          .slice(0, 2)
                          .join("")}
                      </span>
                      <div>
                        <b>{u.name}</b>
                        <small>{u.email}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="users-role">
                      <Shield size={14} />
                      {u.role}
                    </span>
                  </td>
                  <td>
                    <span className={"users-status " + u.status.toLowerCase()}>{u.status}</span>
                  </td>
                  <td>{u.last}</td>
                  <td>
                    <button className="users-more" title="Ações">
                      <MoreHorizontal size={17} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <div className="users-empty">Nenhum usuário encontrado.</div>}
        </div>
      </section>
      <section className="users-roles">
        <div className="users-role-card">
          <ShieldCheck size={18} />
          <div>
            <b>Administrador</b>
            <small>Acesso completo a todos os módulos e configurações.</small>
          </div>
        </div>
        <div className="users-role-card">
          <LockKeyhole size={18} />
          <div>
            <b>Supervisor</b>
            <small>Gestão de operação, equipe, agenda e relatórios.</small>
          </div>
        </div>
        <div className="users-role-card">
          <Clock size={18} />
          <div>
            <b>Técnico</b>
            <small>OS atribuídas, agenda e registros de atendimento.</small>
          </div>
        </div>
        <div className="users-role-card">
          <Mail size={18} />
          <div>
            <b>Financeiro</b>
            <small>Movimentações, recebimentos e relatórios financeiros.</small>
          </div>
        </div>
      </section>
      <p className="users-demo-note">
        * Tela demonstrativa. Autenticação e permissões reais serão implementadas no backend.
      </p>
    </div>
  );
}
