"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui";
import {
  FilterChips,
  ListFilters,
  ListState,
  Pagination,
  RowActions,
} from "@/components/cadastros";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  CUSTOMER_TYPE_LABELS,
  customersApi,
  type Customer,
  type CustomerType,
  type ListStatus,
  type Paginated,
} from "@/lib/cadastros";
import { formatDocument, formatPhone } from "@/lib/format";
import { useApiQuery, useDebouncedValue } from "@/lib/use-api";

type TypeFilter = "" | CustomerType;

const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "COMPANY", label: "Empresas" },
  { value: "PERSON", label: "Pessoas" },
];

/** Lista de clientes da empresa: busca, filtro por tipo, ativos/arquivados e paginação. */
export default function ClientsPage() {
  const { can } = useAuth();
  // Sem customers:write (técnico, financeiro) a tela é só de consulta.
  const canWrite = can("customers:write");
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [type, setType] = useState<TypeFilter>("");
  const [status, setStatus] = useState<ListStatus>("active");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  const list = useApiQuery<Paginated<Customer>>(
    customersApi.listPath({ page, search, status, filters: { type } }),
  );
  const rows = list.data?.data ?? [];

  // Qualquer mudança de filtro volta para a página 1.
  const changeFilter =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  async function toggleArchive(customer: Customer) {
    const archived = customer.archivedAt !== null;
    const question = archived
      ? `Desarquivar "${customer.name}"? Ele volta para a lista de clientes ativos.`
      : `Arquivar "${customer.name}"? Ele sai da lista, mas as OS antigas continuam com o nome dele.`;
    if (!window.confirm(question)) return;
    setBusyId(customer.id);
    setActionError("");
    try {
      await (archived ? customersApi.unarchive(customer.id) : customersApi.archive(customer.id));
      // Se era o último item da página, volta uma página; senão recarrega a mesma.
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else list.reload();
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
        title="Clientes"
        description="Empresas e pessoas que você atende."
        actions={
          canWrite && (
            <Link className="btn-primary" href="/clientes/novo">
              <Plus size={16} /> Novo cliente
            </Link>
          )
        }
      />
      <Panel>
        <ListFilters
          search={searchInput}
          onSearch={changeFilter(setSearchInput)}
          placeholder="Buscar por nome, CPF/CNPJ, telefone ou cidade"
          status={status}
          onStatus={changeFilter(setStatus)}
        >
          <FilterChips
            label="Tipo de cliente"
            options={TYPE_OPTIONS}
            value={type}
            onChange={changeFilter(setType)}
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
          filtered={Boolean(search || type)}
          status={status}
          noun="clientes"
          firstTime={
            <>
              <b>Você ainda não tem clientes.</b>
              <p>Cadastre o primeiro para poder abrir ordens de serviço.</p>
              {canWrite && (
                <Link className="btn-primary" href="/clientes/novo">
                  <Plus size={16} /> Cadastrar primeiro cliente
                </Link>
              )}
            </>
          }
        >
          <div className="os-table-scroll">
            <table className="clients-table cad-table">
              <thead>
                <tr>
                  <th>CLIENTE</th>
                  <th>CPF / CNPJ</th>
                  <th>TELEFONE</th>
                  <th>CIDADE</th>
                  <th className="num">OS</th>
                  {canWrite && <th className="num">AÇÕES</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((customer) => {
                  const document = formatDocument(customer.document);
                  return (
                    <tr key={customer.id}>
                      <td>
                        <b>{customer.name}</b>
                        <span className={`cad-tag ${customer.type === "PERSON" ? "person" : ""}`}>
                          {CUSTOMER_TYPE_LABELS[customer.type]}
                        </span>
                        <small>{customer.email ?? "sem e-mail"}</small>
                      </td>
                      <td className={document ? undefined : "muted"}>
                        {document ?? "não informado"}
                      </td>
                      <td>{formatPhone(customer.phone)}</td>
                      <td className={customer.city ? undefined : "muted"}>
                        {customer.city ?? "—"}
                      </td>
                      <td className="num">{customer.workOrderCount}</td>
                      {canWrite && (
                        <td>
                          <RowActions
                            editHref={`/clientes/${encodeURIComponent(customer.id)}`}
                            archived={customer.archivedAt !== null}
                            busy={busyId === customer.id}
                            onToggleArchive={() => void toggleArchive(customer)}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.data && (
            <Pagination
              shown={rows.length}
              total={list.data.meta.total}
              page={list.data.meta.page}
              totalPages={list.data.meta.totalPages}
              noun="clientes"
              onPage={setPage}
            />
          )}
        </ListState>
      </Panel>
    </div>
  );
}
