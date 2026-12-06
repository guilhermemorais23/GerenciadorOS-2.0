"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui";
import {
  ListFilters,
  ListState,
  Pagination,
  RowActions,
  SelectFilter,
} from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { initials, useAuth } from "@/lib/auth";
import {
  TECHNICIAN_SPECIALTIES_PATH,
  techniciansApi,
  type ListStatus,
  type Paginated,
  type Technician,
} from "@/lib/cadastros";
import { formatPhone } from "@/lib/format";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

/**
 * Lista de técnicos (só no plano Equipe: no Básico a permissão technicians:read não existe,
 * então o menu some e o AppShell bloqueia a rota).
 */
export default function TechniciansPage() {
  const { can } = useAuth();
  const canWrite = can("technicians:write");
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [specialty, setSpecialty] = useState("");
  const [status, setStatus] = useState<ListStatus>("active");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  const list = useApiQuery<Paginated<Technician>>(
    techniciansApi.listPath({ page, search, status, filters: { specialty } }),
  );
  // Especialidades já usadas pela empresa, para o filtro. Se falhar, o filtro só fica vazio.
  const specialties = useApiQuery<{ data: string[] }>(TECHNICIAN_SPECIALTIES_PATH);
  const rows = list.data?.data ?? [];

  // Qualquer mudança de filtro volta para a página 1.
  const changeFilter =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  async function toggleArchive(technician: Technician) {
    const archived = technician.archivedAt !== null;
    const question = archived
      ? `Desarquivar "${technician.name}"? Ele volta para a lista e para "atribuir OS".`
      : `Arquivar "${technician.name}"? Ele sai da lista e de "atribuir OS"; as OS que ele já fez continuam com o nome dele.`;
    if (!window.confirm(question)) return;
    setBusyId(technician.id);
    setActionError("");
    try {
      await (archived
        ? techniciansApi.unarchive(technician.id)
        : techniciansApi.archive(technician.id));
      // Se era o último item da página, volta uma página; senão recarrega a mesma.
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else list.reload();
      specialties.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTROS · PLANO EQUIPE"
        title="Técnicos"
        description="A equipe que recebe as ordens de serviço."
        actions={
          canWrite && (
            <Link className="btn-primary" href="/tecnicos/novo">
              <Plus size={16} /> Novo técnico
            </Link>
          )
        }
      />
      <Panel>
        <ListFilters
          search={searchInput}
          onSearch={changeFilter(setSearchInput)}
          placeholder="Buscar por nome, especialidade, telefone ou cidade"
          status={status}
          onStatus={changeFilter(setStatus)}
        >
          <SelectFilter
            label="Especialidade"
            value={specialty}
            options={specialties.data?.data ?? []}
            onChange={changeFilter(setSpecialty)}
          />
        </ListFilters>
        {actionError && (
          <div className="cad-notice danger" role="alert">
            {actionError}
          </div>
        )}
        <ListState
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          total={list.data?.meta.total}
          filtered={Boolean(search || specialty)}
          status={status}
          noun="técnicos"
          firstTime={
            <>
              <b>Você ainda não tem técnicos.</b>
              <p>Cadastre a sua equipe para poder atribuir as ordens de serviço.</p>
              {canWrite && (
                <Link className="btn-primary" href="/tecnicos/novo">
                  <Plus size={16} /> Cadastrar primeiro técnico
                </Link>
              )}
            </>
          }
        >
          <div className="os-table-scroll">
            <table className="clients-table cad-table">
              <thead>
                <tr>
                  <th>TÉCNICO</th>
                  <th>ESPECIALIDADE</th>
                  <th>TELEFONE</th>
                  <th>CIDADE</th>
                  <th>ACESSO AO APP</th>
                  <th className="num" title="OS em aberto / concluídas">
                    OS ATIVAS / CONCLUÍDAS
                  </th>
                  {canWrite && <th className="num">AÇÕES</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((technician) => (
                  <tr key={technician.id}>
                    <td>
                      <div className="tech-table-person">
                        <span className="tech-avatar" aria-hidden>
                          {initials(technician.name)}
                        </span>
                        <div>
                          <b>{technician.name}</b>
                          <small>{technician.email ?? "sem e-mail"}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      {technician.specialty ? (
                        <span className="cad-tag">{technician.specialty}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>{formatPhone(technician.phone)}</td>
                    <td className={technician.city ? undefined : "muted"}>
                      {technician.city ?? "—"}
                    </td>
                    <td className={technician.hasAccess ? undefined : "muted"}>
                      {technician.hasAccess ? "Com acesso" : "Sem acesso"}
                    </td>
                    <td className="num">
                      {/* Contadores reais de OS (Fase D): em aberto / concluídas. */}
                      <b>{technician.activeWorkOrders}</b>
                      <span className="muted"> / {technician.completedWorkOrders}</span>
                    </td>
                    {canWrite && (
                      <td>
                        <RowActions
                          editHref={`/tecnicos/${encodeURIComponent(technician.id)}`}
                          archived={technician.archivedAt !== null}
                          busy={busyId === technician.id}
                          onToggleArchive={() => void toggleArchive(technician)}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.data && (
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="técnicos"
              onPage={setPage}
            />
          )}
        </ListState>
      </Panel>
    </div>
  );
}
