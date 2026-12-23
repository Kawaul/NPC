import { pythonAdapter } from "./python";
import type { LanguageAdapter } from "./types";

const adapters = new Map<string, LanguageAdapter>([[pythonAdapter.id, pythonAdapter]]);

export function getLanguage(id: string): LanguageAdapter | undefined {
  return adapters.get(id);
}

export function supportedLanguages(): string[] {
  return [...adapters.keys()];
}

export type { LanguageAdapter } from "./types";
