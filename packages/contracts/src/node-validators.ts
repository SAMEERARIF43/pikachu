import { Ajv } from "ajv";
import formats from "ajv-formats";
import type { Static } from "@sinclair/typebox";
import { schema, type definitions } from "./schema.ts";

const ajv = new Ajv({ strict: true, ownProperties: true });
formats.default(ajv);
ajv.addSchema(schema);

type Contracts = typeof definitions;
export function parse<K extends keyof Contracts>(name: K, data: unknown): Static<Contracts[K]> {
  const validate = ajv.getSchema<Static<Contracts[K]>>(schema.$id + "#/definitions/" + name);
  if (!validate || !validate(data)) {
    throw new Error(name + ": " + ajv.errorsText(validate?.errors));
  }
  return data as Static<Contracts[K]>;
}
