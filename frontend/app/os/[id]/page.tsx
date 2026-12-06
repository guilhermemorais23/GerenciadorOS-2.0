"use client";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  Phone,
  Camera,
  Package,
  Clock3,
  MoreHorizontal,
} from "lucide-react";
import { PageHeader, PrimaryButton, SecondaryButton, StatusBadge, Panel } from "@/components/ui";

const steps = [
  {
    title: "OS criada",
    description: "Solicitação registrada pelo administrador",
    time: "30 nov · 09:12",
    done: true,
  },
  {
    title: "Técnico designado",
    description: "Carlos Silva foi vinculado à ordem",
    time: "30 nov · 09:20",
    done: true,
  },
  {
    title: "Atendimento iniciado",
    description: "Técnico iniciou o atendimento no local",
    time: "30 nov · 14:06",
    done: true,
  },
  {
    title: "Execução do serviço",
    description: "Diagnóstico e manutenção em andamento",
    time: "Em andamento",
    done: false,
  },
  {
    title: "Finalização",
    description: "Checklist, fotos e confirmação do cliente",
    time: "Pendente",
    done: false,
  },
];
export default function OrderDetailsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const orderId = String(params.id ?? "01482")
    .replace(/^OS-/, "")
    .padStart(5, "0");
  const [status, setStatus] = useState("Em andamento");
  // A demonstração só tem dados da OS-01482: outras ordens mostram "não encontrada" em vez
  // de exibir os dados de outra OS como se fossem desta.
  if (orderId !== "01482") {
    return (
      <div className="os-page">
        <section className="panel os-not-found">
          <h1>OS-{orderId} não encontrada</h1>
          <p>
            Esta demonstração possui detalhes completos apenas para a OS-01482. Não exibiremos os
            dados de outra ordem como se fossem desta.
          </p>
          <SecondaryButton onClick={() => router.push("/os")}>Ver lista de ordens</SecondaryButton>
        </section>
      </div>
    );
  }
  return (
    <div className="os-page">
      <PageHeader
        eyebrow={`ORDEM DE SERVIÇO · OS-${orderId}`}
        title="Manutenção preventiva de AC"
        description="Hospital São Lucas · Unidade Centro"
        actions={
          <>
            <SecondaryButton onClick={() => router.push("/os")}>
              <MoreHorizontal size={16} /> Lista de OS
            </SecondaryButton>
            <PrimaryButton
              onClick={() =>
                setStatus((s) => (s === "Em andamento" ? "Concluída" : "Em andamento"))
              }
            >
              {" "}
              {status === "Em andamento" ? "Concluir OS" : "Reabrir OS"}
            </PrimaryButton>
          </>
        }
      />
      <div className="detail-status-row">
        <StatusBadge label={status} />
        <span className="priority priority-alta">Prioridade alta</span>
        <span className="detail-muted">
          <Clock3 size={14} /> Aberta há 2h 18min
        </span>
      </div>
      <div className="detail-grid">
        <section className="detail-main">
          <Panel>
            <div className="detail-panel-title">
              <h2>Resumo do atendimento</h2>
              <span className="detail-muted">Atualizado há 8 min</span>
            </div>
            <div className="detail-summary-grid">
              <div>
                <small>Equipamento</small>
                <b>Ar-condicionado split · 24.000 BTUs</b>
              </div>
              <div>
                <small>Solicitação</small>
                <b>Revisão preventiva e limpeza de filtros</b>
              </div>
              <div>
                <small>Agendamento</small>
                <b>Hoje, 30 nov · 14:00–16:00</b>
              </div>
              <div>
                <small>Local</small>
                <b>Bloco B · 3º andar</b>
              </div>
            </div>
            <div className="detail-description">
              <small>DESCRIÇÃO</small>
              <p>
                Realizar manutenção preventiva no equipamento, verificar funcionamento, limpar
                filtros e conferir possíveis ruídos ou vazamentos.
              </p>
            </div>
          </Panel>
          <Panel>
            <div className="detail-panel-title">
              <h2>Checklist de execução</h2>
              <span className="detail-progress">2 de 5 itens</span>
            </div>
            <div className="detail-checklist">
              <div className="check-done">
                <CheckCircle2 size={17} /> Inspeção visual do equipamento
              </div>
              <div className="check-done">
                <CheckCircle2 size={17} /> Verificação de funcionamento
              </div>
              <div>
                <ClipboardCheck size={17} /> Limpeza dos filtros
              </div>
              <div>
                <ClipboardCheck size={17} /> Conferência de pressão e temperatura
              </div>
              <div>
                <ClipboardCheck size={17} /> Registrar conclusão e orientação ao cliente
              </div>
            </div>
          </Panel>
          <Panel>
            <div className="detail-panel-title">
              <h2>Fotos do atendimento</h2>
              <button className="detail-action">
                Ver todas <ArrowLeft size={13} />
              </button>
            </div>
            <div className="detail-photo-placeholder">
              <div>
                <Camera size={22} />
                <b>Fotos antes e depois</b>
                <small>Nenhuma foto adicionada ainda</small>
              </div>
              <button
                className="btn-secondary"
                disabled
                title="Upload de arquivos será habilitado na integração"
              >
                Adicionar fotos · indisponível
              </button>
            </div>
          </Panel>
          <Panel>
            <div className="detail-panel-title">
              <h2>Materiais e peças</h2>
              <button
                className="detail-action"
                disabled
                title="Registro de materiais será habilitado com o backend"
              >
                Adicionar item · indisponível
              </button>
            </div>
            <div className="detail-empty">
              <Package size={18} /> Nenhum material registrado nesta OS.
            </div>
          </Panel>
        </section>
        <aside className="detail-side">
          <Panel>
            <div className="detail-panel-title">
              <h2>Responsável</h2>
            </div>
            <div className="detail-person">
              <div className="detail-avatar">CS</div>
              <div>
                <b>Carlos Silva</b>
                <small>Técnico · Climatização</small>
              </div>
            </div>
            <div className="detail-contact">
              <Phone size={15} /> (83) 98888-1234
            </div>
            <div className="detail-contact">
              <CalendarClock size={15} /> Hoje · 14:00
            </div>
          </Panel>
          <Panel>
            <div className="detail-panel-title">
              <h2>Cliente</h2>
            </div>
            <div className="detail-person">
              <div className="detail-avatar client-avatar">HS</div>
              <div>
                <b>Hospital São Lucas</b>
                <small>Cliente corporativo</small>
              </div>
            </div>
            <div className="detail-contact">
              <MapPin size={15} /> Av. Epitácio Pessoa, 1200 · João Pessoa
            </div>
            <button
              className="detail-action full"
              disabled
              title="Navegação para cliente será vinculada quando os dados estiverem conectados"
            >
              Cadastro do cliente · indisponível
            </button>
          </Panel>
          <Panel>
            <div className="detail-panel-title">
              <h2>Histórico</h2>
            </div>
            <div className="detail-timeline">
              {steps.map((s) => (
                <div className="timeline-item" key={s.title}>
                  <div className={s.done ? "timeline-marker done" : "timeline-marker"}>
                    {s.done && <CheckCircle2 size={12} />}
                  </div>
                  <div>
                    <b>{s.title}</b>
                    <small>{s.description}</small>
                    <span>{s.time}</span>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
