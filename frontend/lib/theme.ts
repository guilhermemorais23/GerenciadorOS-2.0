/**
 * Tema da tela (escuro, claro ou igual ao sistema).
 *
 * A escolha fica só no navegador (localStorage), não vai para o servidor. O atributo
 * data-theme="dark" | "light" no <html> é o que troca as cores (ver app/tema-cores.css).
 *
 * Este arquivo não usa React para poder ser importado também pelo layout (servidor),
 * que precisa do script de inicialização. O hook fica em components/theme-sync.tsx.
 */

/** O que o usuário escolheu no menu. */
export type ThemePreference = "dark" | "light" | "system";
/** O tema efetivamente aplicado na tela. */
export type ResolvedTheme = "dark" | "light";

/** Chave no localStorage. Se mudar, mude também em THEME_INIT_SCRIPT. */
export const THEME_STORAGE_KEY = "gos-tema";
/** Padrão de quem nunca escolheu: escuro, como o sistema sempre foi. */
export const DEFAULT_THEME: ThemePreference = "dark";

export const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "dark", label: "Escuro" },
  { value: "light", label: "Claro" },
  { value: "system", label: "Igual ao sistema" },
];

/** Evento disparado nesta aba quando a escolha muda (para o menu se atualizar). */
const CHANGE_EVENT = "gos-tema-mudou";
const SYSTEM_LIGHT_QUERY = "(prefers-color-scheme: light)";

/**
 * Script que roda no <head>, antes da primeira pintura, para a tela já abrir no tema
 * certo (sem "piscar" escuro antes do claro). Mesma lógica de readThemePreference/resolveTheme,
 * escrita em JS simples porque vai como texto dentro da página.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");var t=p==="light"?"light":p==="system"&&window.matchMedia("${SYSTEM_LIGHT_QUERY}").matches?"light":"dark";document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

function isPreference(value: unknown): value is ThemePreference {
  return value === "dark" || value === "light" || value === "system";
}

/** Lê a escolha salva; qualquer valor estranho (ou localStorage bloqueado) vira o padrão. */
export function readThemePreference(): ThemePreference {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Converte a escolha no tema real ("igual ao sistema" consulta o sistema operacional). */
export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "system") {
    return window.matchMedia(SYSTEM_LIGHT_QUERY).matches ? "light" : "dark";
  }
  return preference;
}

/** Põe o tema no <html> (só mexe se mudou, para não disparar repintura à toa). */
export function applyTheme(preference: ThemePreference = readThemePreference()) {
  const theme = resolveTheme(preference);
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== theme) root.setAttribute("data-theme", theme);
}

/** Salva a escolha, aplica na hora e avisa quem estiver ouvindo nesta aba. */
export function saveThemePreference(preference: ThemePreference) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Navegador sem localStorage (modo restrito): aplica só nesta visita.
  }
  applyTheme(preference);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Avisa quando o tema pode ter mudado: escolha nesta aba, escolha em outra aba
 * (evento "storage") ou troca de claro/escuro no sistema operacional.
 * Devolve a função que para de ouvir.
 */
export function subscribeTheme(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_STORAGE_KEY) onChange();
  };
  const media = window.matchMedia(SYSTEM_LIGHT_QUERY);
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  media.addEventListener("change", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
    media.removeEventListener("change", onChange);
  };
}
