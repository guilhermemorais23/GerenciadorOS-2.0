import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";

/** Botão "Voltar" padrão do sistema. O AppShell o exibe automaticamente em todas as telas. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="back-link">
      <ArrowLeft size={15} /> {label}
    </Link>
  );
}

export type StatusTone = "blue" | "green" | "amber" | "red" | "gray";

const statusToneByLabel: Record<string, StatusTone> = {
  "Em andamento": "blue",
  Agendada: "amber",
  Aguardando: "gray",
  Concluída: "green",
  Cancelada: "red",
  Atrasada: "red",
  Ativo: "green",
  Inativo: "gray",
  Disponível: "green",
  Offline: "gray",
};

export function StatusBadge({ label, tone }: { label: string; tone?: StatusTone }) {
  const resolvedTone = tone ?? statusToneByLabel[label] ?? "gray";
  return <span className={`badge badge-${resolvedTone}`}>{label}</span>;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </header>
  );
}

export function PrimaryButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button className="btn-primary" onClick={onClick}>
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button className="btn-secondary" onClick={onClick}>
      {children}
    </button>
  );
}

export function SearchField({
  placeholder = "Buscar...",
  value,
  onChange,
}: {
  placeholder?: string;
  value?: string;
  onChange?: (value: string) => void;
}) {
  return (
    <div className="searchbox">
      <Search size={17} />
      <input value={value} onChange={(e) => onChange?.(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  children,
  action,
}: {
  title?: string;
  subtitle?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="panel">
      {(title || subtitle || action) && (
        <div className="panel-header">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function ViewAllLink({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <button className="text-link" onClick={onClick}>
      {children}
      <ChevronRight size={15} />
    </button>
  );
}
