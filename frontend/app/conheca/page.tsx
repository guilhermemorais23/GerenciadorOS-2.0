import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  Camera,
  CheckCircle2,
  ClipboardList,
  FileSignature,
  FileText,
  LogIn,
  ShieldCheck,
  Smartphone,
  Users,
  Wallet,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { PedidoTesteForm } from "./pedido-teste";
import "./landing.css";

export const metadata: Metadata = {
  title: "Gerenciador OS 2.0 — Orçamentos, OS, agenda e recebimentos num só lugar",
  description:
    "Sistema para empresas de serviço técnico: orçamento que vira OS com um clique, agenda da equipe, relatório com fotos e assinatura, PDF por e-mail e controle do que falta receber.",
};

const FEATURES = [
  {
    icon: ClipboardList,
    title: "Orçamento que vira OS",
    text: "Monte o orçamento com serviços do catálogo e materiais. Aprovou? A OS nasce sozinha, com os itens copiados e o técnico escolhido.",
  },
  {
    icon: CalendarDays,
    title: "Agenda da equipe",
    text: "Veja os atendimentos por dia, semana ou mês, filtre por técnico e troque data ou responsável direto pelo painel da OS.",
  },
  {
    icon: Camera,
    title: "Relatório com fotos",
    text: "O técnico registra o que fez, anexa fotos e conclui o atendimento pelo celular, sem papel e sem retrabalho.",
  },
  {
    icon: FileSignature,
    title: "Assinatura e PDF",
    text: "Cliente e técnico assinam na tela. O PDF da OS sai com QR code de verificação e vai por e-mail.",
  },
  {
    icon: Wallet,
    title: "Financeiro sem planilha",
    text: "A receber e Recebidos com totais, forma de pagamento e o link para a OS. Marque como pago com um clique.",
  },
  {
    icon: ShieldCheck,
    title: "Cada um vê o que precisa",
    text: "Perfis de dono, administrador, gestor, técnico e financeiro. O técnico vê só as OS dele e não vê valores.",
  },
];

const STEPS = [
  {
    n: "1",
    title: "Orçamento",
    text: "Cliente rápido, itens do catálogo e número sequencial (ORC-00001).",
  },
  { n: "2", title: "Aprovação", text: "Aprovou, a OS é criada com técnico e data do atendimento." },
  {
    n: "3",
    title: "Atendimento",
    text: "Aberta, Agendada, Em andamento, Concluída. Tudo com histórico.",
  },
  { n: "4", title: "Recebimento", text: "A OS entra em A receber até a gestão marcar como paga." },
];

const PLANS = [
  {
    name: "Básico",
    slug: "basico",
    tagline: "Para quem atende sozinho ou com equipe pequena.",
    items: [
      "Orçamentos e ordens de serviço",
      "Agenda do dia, semana e mês",
      "PDF com assinatura e envio por e-mail",
      "Financeiro: a receber e recebidos",
    ],
  },
  {
    name: "Equipe",
    slug: "equipe",
    tagline: "Para empresas com técnicos em campo.",
    featured: true,
    items: [
      "Tudo do Básico",
      "Cadastro de técnicos e escolha do responsável",
      "Agenda filtrada por técnico",
      "Acesso do técnico só às OS dele",
    ],
  },
];

export default function LandingPage() {
  return (
    <div className="lp">
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-inner">
          <Link href="/conheca" className="lp-brand" aria-label="Gerenciador OS 2.0">
            <BrandLogo size={38} />
          </Link>
          <nav className="lp-nav-links" aria-label="Seções">
            <a href="#recursos">Recursos</a>
            <a href="#como-funciona">Como funciona</a>
            <a href="#planos">Planos</a>
          </nav>
          <Link href="/login" className="lp-btn lp-btn-ghost">
            <LogIn size={16} /> Entrar
          </Link>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-wrap lp-hero-grid">
            <div>
              <span className="lp-pill">Para empresas de serviço técnico</span>
              <h1>
                Do orçamento ao recebimento, <em>sem perder nenhuma OS</em>.
              </h1>
              <p className="lp-lead">
                Orçamentos, ordens de serviço, agenda da equipe e o que falta receber, num só lugar.
                O escritório organiza, o técnico executa pelo celular e o cliente recebe o PDF
                assinado.
              </p>
              <div className="lp-cta">
                <a href="#testar" className="lp-btn lp-btn-primary">
                  Quero testar grátis <ArrowRight size={18} />
                </a>
                <a href="#recursos" className="lp-btn lp-btn-ghost">
                  Ver recursos
                </a>
              </div>
              <ul className="lp-checks">
                <li>
                  <CheckCircle2 size={16} /> Feito para o celular do técnico
                </li>
                <li>
                  <CheckCircle2 size={16} /> Tema claro e escuro
                </li>
              </ul>
            </div>

            <div className="lp-phone-stage" aria-hidden>
              <div className="lp-float lp-float-a">
                <CheckCircle2 size={16} /> OS-00229 concluída
              </div>
              <div className="lp-float lp-float-b">
                <FileSignature size={16} /> PDF assinado enviado
              </div>
              <div className="lp-phone">
                <div className="lp-phone-notch" />
                <div className="lp-phone-screen">
                  <div className="lp-app-top">
                    <div>
                      <small>Quinta, 17 dez</small>
                      <b>Minha agenda</b>
                    </div>
                    <span className="lp-app-avatar">JS</span>
                  </div>
                  <div className="lp-app-stats">
                    <div>
                      <b>4</b>
                      <small>Hoje</small>
                    </div>
                    <div>
                      <b>1</b>
                      <small>Em andamento</small>
                    </div>
                    <div className="ok">
                      <b>2</b>
                      <small>Concluídas</small>
                    </div>
                  </div>
                  <div className="lp-app-os active">
                    <div className="lp-app-os-head">
                      <span className="lp-mock-code">OS-00231</span>
                      <span className="lp-mock-status blue">Em andamento</span>
                    </div>
                    <b>Manutenção ar-condicionado</b>
                    <small>Clínica Boa Saúde · Rua das Flores, 120</small>
                    <div className="lp-app-actions">
                      <span>
                        <Camera size={14} /> Foto
                      </span>
                      <span>
                        <FileSignature size={14} /> Assinar
                      </span>
                      <span className="primary">
                        <CheckCircle2 size={14} /> Concluir
                      </span>
                    </div>
                  </div>
                  {[
                    ["OS-00232", "Instalação elétrica", "Padaria Central", "Agendada", "purple"],
                    ["OS-00229", "Troca de compressor", "Mercado Bom Preço", "Concluída", "green"],
                  ].map(([code, title, client, status, tone]) => (
                    <div key={code} className="lp-app-os">
                      <div className="lp-app-os-head">
                        <span className="lp-mock-code">{code}</span>
                        <span className={`lp-mock-status ${tone}`}>{status}</span>
                      </div>
                      <b>{title}</b>
                      <small>{client}</small>
                    </div>
                  ))}
                  <div className="lp-app-tabbar">
                    <span className="on">
                      <CalendarDays size={16} />
                    </span>
                    <span>
                      <ClipboardList size={16} />
                    </span>
                    <span>
                      <Camera size={16} />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="recursos" className="lp-section">
          <div className="lp-wrap">
            <div className="lp-head">
              <h2>Tudo o que a operação precisa</h2>
              <p>Feito para o dia a dia de quem vende, agenda, executa e cobra serviço técnico.</p>
            </div>
            <div className="lp-features">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <article key={title} className="lp-card">
                  <div className="lp-icon">
                    <Icon size={22} />
                  </div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="como-funciona" className="lp-section lp-alt">
          <div className="lp-wrap">
            <div className="lp-head">
              <h2>Como funciona</h2>
              <p>Um caminho só, do primeiro contato ao dinheiro no caixa.</p>
            </div>
            <ol className="lp-steps">
              {STEPS.map((s) => (
                <li key={s.n}>
                  <span className="lp-step-n">{s.n}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap lp-split">
            <div className="lp-split-item">
              <Users size={26} />
              <h3>Para a gestão</h3>
              <p>
                Painel com os números do período e alertas de OS atrasadas, atendimentos de hoje e
                OS sem técnico. Busca global para achar qualquer cliente, orçamento ou OS.
              </p>
            </div>
            <div className="lp-split-item">
              <Smartphone size={26} />
              <h3>Para o técnico</h3>
              <p>
                Telas pensadas para o celular, com botões grandes. Ele vê a agenda dele, registra o
                atendimento, tira fotos e colhe a assinatura do cliente.
              </p>
            </div>
            <div className="lp-split-item">
              <FileText size={26} />
              <h3>Para o cliente</h3>
              <p>
                PDF da OS com a sua marca, enviado por e-mail, com QR code para conferir que o
                documento é verdadeiro.
              </p>
            </div>
          </div>
        </section>

        <section id="planos" className="lp-section lp-alt">
          <div className="lp-wrap">
            <div className="lp-head">
              <h2>Planos</h2>
              <p>
                Comece no Básico e mude para o Equipe quando a operação crescer. Valores em breve.
              </p>
            </div>
            <div className="lp-plans">
              {PLANS.map((p) => (
                <article key={p.name} className={`lp-plan${p.featured ? " featured" : ""}`}>
                  {p.featured && <span className="lp-pill">Mais completo</span>}
                  <h3>{p.name}</h3>
                  <p className="lp-plan-tag">{p.tagline}</p>
                  <ul>
                    {p.items.map((i) => (
                      <li key={i}>
                        <CheckCircle2 size={16} /> {i}
                      </li>
                    ))}
                  </ul>
                  <a
                    href={`?plano=${p.slug}#testar`}
                    className={`lp-btn ${p.featured ? "lp-btn-primary" : "lp-btn-ghost"}`}
                  >
                    Quero testar o {p.name}
                  </a>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="testar" className="lp-final">
          <div className="lp-wrap lp-final-grid">
            <div>
              <h2>Teste com a sua empresa</h2>
              <p>
                Preencha e mande a mensagem pelo WhatsApp. Você recebe um link de acesso com a sua
                empresa já criada, testa com sua equipe e depois a gente conversa sobre valores.
              </p>
              <ol className="lp-final-passos">
                <li>Você manda a mensagem</li>
                <li>Recebe o link de acesso</li>
                <li>Testa com sua equipe</li>
              </ol>
            </div>
            <PedidoTesteForm />
          </div>
        </section>
      </main>

      <div className="lp-mobile-cta">
        <a href="#testar" className="lp-btn lp-btn-primary">
          Quero testar grátis <ArrowRight size={18} />
        </a>
      </div>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-inner">
          <BrandLogo size={28} />
          <small>© {new Date().getFullYear()} Gerenciador OS 2.0</small>
        </div>
      </footer>
    </div>
  );
}
