"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import {
  applyTheme,
  DEFAULT_THEME,
  readThemePreference,
  saveThemePreference,
  subscribeTheme,
  type ThemePreference,
} from "@/lib/theme";

/**
 * Mantém o atributo data-theme do <html> em dia depois que a página carregou:
 * - reaplica logo ao montar (em desenvolvimento o React limpa os atributos do <html>
 *   que o script do <head> pôs; em produção isto não muda nada);
 * - acompanha a troca feita em outra aba e, no modo "igual ao sistema", a troca de
 *   claro/escuro no sistema operacional.
 * Não desenha nada na tela.
 */
export function ThemeSync() {
  useLayoutEffect(() => {
    applyTheme();
    return subscribeTheme(() => applyTheme());
  }, []);
  return null;
}

/** Escolha atual do tema e a função para trocar (usado no menu do usuário). */
export function useThemePreference(): [ThemePreference, (value: ThemePreference) => void] {
  const preference = useSyncExternalStore(
    subscribeTheme,
    readThemePreference,
    // No servidor não há localStorage: usa o padrão.
    () => DEFAULT_THEME,
  );
  return [preference, saveThemePreference];
}
