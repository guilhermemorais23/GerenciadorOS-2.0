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
import { useAuth } from "@/lib/auth";
import {
  SERVICE_CATEGORIES_PATH,
  servicesApi,
  type ListStatus,
  type Paginated,
  type Service,
} from "@/lib/cadastros";
import { formatDuration, formatMoney } from "@/lib/format";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

/** Tabela de serviços e preços de referência da empresa. */
export default function ServicesPage() {
  const { can } = useAuth();
  const canWrite = can("services:write");
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<ListStatus>("active");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  const list = useApiQuery<Paginated<Service>>(
    servicesApi.listPath({ page, search, status, filters: { category } }),
  );
  // Categorias já usadas pela empresa, para o filtro. Se falhar, o filtro só fica vazio.
  const categories = useApiQuery<{ data: string[] }>(SERVICE_CATEGORIES_PATH);
  const rows = list.data?.data ?? [];

  // Qualquer mudança de filtro volta para a página 1.
  const changeFilter =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  async function toggleArchive(service: Service) {
    const archived = service.archivedAt !== null;
    const question = archived
      ? `Desarquivar "${service.name}"? Ele volta a aparecer na hora de abrir uma OS.`
      : `Arquivar "${service.name}"? Ele sai da lista na hora de abrir uma OS; as OS antigas não mudam.`;
    if (!window.confirm(question)) return;
    setBusyId(service.id);
    setActionError("");
    try {
      await (archived ? servicesApi.unarchive(service.id) : servicesApi.archive(service.id));
      // Se era o último item da página, volta uma página; senão recarrega a mesma.
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else list.reload();
      categories.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTROS"
        title="Serviços"
        description="Sua tabela de serviços e preços de referência."
        actions={
          canWrite && (
            <Link className="btn-primary" href="/servicos/novo">
              <Plus size={16} /> Novo serviço
            </Link>
          )
        }
      />
      <Panel>
        <ListFilters
          search={searchInput}
          onSearch={changeFilter(setSearchInput)}
          placeholder="Buscar serviço ou categoria"
          status={status}
          onStatus={changeFilter(setStatus)}
        >
          <SelectFilter
            label="Categoria"
            value={category}
            options={categories.data?.data ?? []}
            onChange={changeFilter(setCategory)}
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
          filtered={Boolean(search || category)}
          status={status}
          noun="serviços"
          firstTime={
            <>
              <b>Você ainda não tem serviços.</b>
              <p>Cadastre os serviços que você faz para agilizar a abertura das OS.</p>
              {canWrite && (
                <Link className="btn-primary" href="/servicos/novo">
                  <Plus size={16} /> Cadastrar primeiro serviço
                </Link>
              )}
            </>
          }
        >
          <div className="os-table-scroll">
            <table className="clients-table cad-table">
              <thead>
                <tr>
                  <th>SERVIÇO</th>
                  <th>CATEGORIA</th>
                  <th>DURAÇÃO ESTIMADA</th>
                  <th className="num">PREÇO BASE</th>
                  {canWrite && <th className="num">AÇÕES</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((service) => (
                  <tr key={service.id}>
                    <td>
                      <b>{service.name}</b>
                      <small>{service.description ?? "sem descrição"}</small>
                    </td>
                    <td>
                      <span className="cad-tag">{service.category}</span>
                    </td>
                    <td className={service.estimatedMinutes === null ? "muted" : undefined}>
                      {formatDuration(service.estimatedMinutes)}
                    </td>
                    <td className="num">{formatMoney(service.basePriceCents)}</td>
                    {canWrite && (
                      <td>
                        <RowActions
                          editHref={`/servicos/${encodeURIComponent(service.id)}`}
                          archived={service.archivedAt !== null}
                          busy={busyId === service.id}
                          onToggleArchive={() => void toggleArchive(service)}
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
              noun="serviços"
              onPage={setPage}
            />
          )}
          <p className="cad-field-hint">O preço base é só sugestão: na OS dá para mudar o valor.</p>
        </ListState>
      </Panel>
    </div>
  );
}
