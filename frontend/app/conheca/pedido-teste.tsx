"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Check, Copy, MessageCircle } from "lucide-react";
import { linkWhatsApp, montarMensagemTeste, type PedidoTeste } from "@/lib/contato";

const PLANOS: PedidoTeste["plano"][] = ["Básico", "Equipe", "Ainda não sei"];

/**
 * Formulário "Quero testar": monta a mensagem e abre o WhatsApp do dono do sistema.
 * Ele responde com o acesso de teste (empresa criada + link de convite) e depois fala de valores.
 */
export function PedidoTesteForm() {
  // useSearchParams exige Suspense no Next.
  return (
    <Suspense>
      <Formulario />
    </Suspense>
  );
}

/** Os botões dos planos mandam ?plano=basico|equipe: o plano já vem marcado. */
function planoInicial(valor: string | null): PedidoTeste["plano"] {
  if (valor === "basico") return "Básico";
  return "Equipe";
}

function Formulario() {
  const params = useSearchParams();
  const [nome, setNome] = useState("");
  const [empresa, setEmpresa] = useState("");
  const [plano, setPlano] = useState<PedidoTeste["plano"]>(() => planoInicial(params.get("plano")));
  const [tecnicos, setTecnicos] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [mensagemPronta, setMensagemPronta] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!nome.trim() || !empresa.trim()) {
      setErro("Preencha seu nome e o nome da empresa.");
      return;
    }
    setErro(null);
    const mensagem = montarMensagemTeste({ nome, empresa, plano, tecnicos });
    const link = linkWhatsApp(mensagem);
    if (link) {
      window.open(link, "_blank", "noopener");
    } else {
      setMensagemPronta(mensagem);
    }
  };

  const copiar = async () => {
    if (!mensagemPronta) return;
    await navigator.clipboard.writeText(mensagemPronta);
    setCopiado(true);
  };

  return (
    <form className="lp-form" onSubmit={enviar} noValidate>
      <div className="lp-form-row">
        <label>
          Seu nome
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex.: Ana Souza"
            autoComplete="name"
          />
        </label>
        <label>
          Nome da empresa
          <input
            value={empresa}
            onChange={(e) => setEmpresa(e.target.value)}
            placeholder="Ex.: Frio Max Climatização"
            autoComplete="organization"
          />
        </label>
      </div>

      <fieldset className="lp-form-planos">
        <legend>Plano de interesse</legend>
        {PLANOS.map((p) => (
          <label key={p} className={plano === p ? "on" : ""}>
            <input
              type="radio"
              name="plano"
              value={p}
              checked={plano === p}
              onChange={() => setPlano(p)}
            />
            {p}
          </label>
        ))}
      </fieldset>

      <label>
        <span>
          Quantos técnicos em campo? <small>(opcional)</small>
        </span>
        <input
          value={tecnicos}
          onChange={(e) => setTecnicos(e.target.value)}
          inputMode="numeric"
          placeholder="Ex.: 3"
        />
      </label>

      {erro && (
        <p className="lp-form-erro" role="alert">
          {erro}
        </p>
      )}

      <button type="submit" className="lp-btn lp-btn-whats">
        <MessageCircle size={18} /> Pedir meu teste pelo WhatsApp
      </button>
      <p className="lp-form-nota">Você recebe o link de acesso da sua empresa e testa à vontade.</p>

      {mensagemPronta && (
        <div className="lp-form-pronta">
          <pre>{mensagemPronta}</pre>
          <button type="button" className="lp-btn lp-btn-ghost" onClick={copiar}>
            {copiado ? <Check size={16} /> : <Copy size={16} />}{" "}
            {copiado ? "Copiado" : "Copiar mensagem"}
          </button>
        </div>
      )}
    </form>
  );
}
