"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Plus, Search, Users, Building2, Phone, MapPin, MoreHorizontal } from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton, Panel } from "@/components/ui";
const clients = [
  {
    name: "Hospital São Lucas",
    type: "Empresa",
    doc: "12.345.678/0001-90",
    phone: "(83) 3333-1200",
    city: "João Pessoa · PB",
    orders: 18,
  },
  {
    name: "Clínica Vida",
    type: "Empresa",
    doc: "23.456.789/0001-01",
    phone: "(83) 3222-4510",
    city: "João Pessoa · PB",
    orders: 12,
  },
  {
    name: "Laboratório Central",
    type: "Empresa",
    doc: "34.567.890/0001-12",
    phone: "(83) 3244-0090",
    city: "João Pessoa · PB",
    orders: 9,
  },
  {
    name: "Roberto Almeida",
    type: "Pessoa física",
    doc: "123.456.789-00",
    phone: "(83) 98888-1200",
    city: "Cabedelo · PB",
    orders: 4,
  },
  {
    name: "Hotel Boa Viagem",
    type: "Empresa",
    doc: "45.678.901/0001-23",
    phone: "(83) 3300-0980",
    city: "João Pessoa · PB",
    orders: 22,
  },
  {
    name: "Edifício Atlântico",
    type: "Empresa",
    doc: "56.789.012/0001-34",
    phone: "(83) 3210-7700",
    city: "João Pessoa · PB",
    orders: 15,
  },
];
export default function ClientsPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const filtered = useMemo(
    () =>
      clients.filter((c) =>
        [c.name, c.doc, c.phone, c.city].join(" ").toLowerCase().includes(q.toLowerCase()),
      ),
    [q],
  );
  return (
    <div className="os-page">
      <PageHeader
        eyebrow="CADASTROS"
        title="Clientes"
        description="Centralize os dados e o histórico de atendimento dos seus clientes."
        actions={
          <PrimaryButton onClick={() => router.push("/clientes/novo")}>
            <Plus size={16} /> Novo cliente
          </PrimaryButton>
        }
      />
      <div className="client-metrics">
        <div>
          <Users />
          <span>Clientes cadastrados</span>
          <b>248</b>
        </div>
        <div>
          <Building2 />
          <span>Empresas</span>
          <b>182</b>
        </div>
        <div>
          <Phone />
          <span>Com contato cadastrado</span>
          <b>241</b>
        </div>
      </div>
      <Panel title="Base de clientes" subtitle="Clientes e empresas cadastradas">
        <div className="clients-toolbar">
          <div className="searchbox">
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar cliente, documento, telefone ou cidade"
            />
          </div>
          <SecondaryButton>Filtros</SecondaryButton>
        </div>
        <div className="os-table-scroll">
          <table className="clients-table">
            <thead>
              <tr>
                <th>CLIENTE</th>
                <th>DOCUMENTO</th>
                <th>TELEFONE</th>
                <th>LOCALIZAÇÃO</th>
                <th>OS</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.name}>
                  <td>
                    <b>{c.name}</b>
                    <small>{c.type}</small>
                  </td>
                  <td>{c.doc}</td>
                  <td>{c.phone}</td>
                  <td>
                    <span className="client-location">
                      <MapPin size={13} />
                      {c.city}
                    </span>
                  </td>
                  <td>
                    <span className="client-order-count">{c.orders}</span>
                  </td>
                  <td>
                    <button className="icon-btn small">
                      <MoreHorizontal size={17} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && <div className="os-empty">Nenhum cliente encontrado.</div>}
        </div>
      </Panel>
    </div>
  );
}
