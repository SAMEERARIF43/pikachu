// Provided by the desktop Vite plugin. Never fall back to compilation in a webview.
import validators from "virtual:contract-validators";
import type { Static } from "@sinclair/typebox";
import type { definitions } from "./schema.ts";

type Contracts = typeof definitions;
export function parse<K extends keyof Contracts>(name: K, data: unknown): Static<Contracts[K]> {
  if (!Object.hasOwn(validators, name) || !validators[name]?.(data)) throw new Error("Invalid " + name);
  return data as Static<Contracts[K]>;
}
