import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "vite";

test("Vite browser graph uses the desktop's precompiled validators under strict CSP", async () => {
  const root = fileURLToPath(new URL("../../../frontend/", import.meta.url));
  const bundle = await build({
    root,
    configLoader: "runner",
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [
      {
        name: "contract-probe",
        resolveId(id) {
          if (id === "probe") return "\0probe";
        },
        load(id) {
          if (id === "\0probe")
            return `
        import {acceptEvent,acceptAgentStep,validateStop,computeApprovalDigest,computeActionInputsHash,verifyApprovalRecord} from "@pikachu/contracts";
        globalThis.api={acceptEvent,acceptAgentStep,validateStop,computeApprovalDigest,computeActionInputsHash,verifyApprovalRecord};`;
        },
      },
    ],
    build: {
      write: false,
      emptyOutDir: false,
      minify: false,
      rollupOptions: {
        input: "probe",
        output: { format: "iife" },
        onwarn(w, warn) {
          if (/externalized|node:/.test(w.message)) throw Error(w.message);
          warn(w);
        },
      },
    },
  });
  assert.ok("output" in bundle);
  const chunk = bundle.output[0];
  assert.deepEqual(chunk.imports, []);
  assert.doesNotMatch(
    Object.keys(chunk.modules).join("\n"),
    /node:|browser-external|ajv\/dist\/compile|node-validators/,
  );
  assert.doesNotMatch(chunk.code, /\bBuffer\b|new Function\b|\beval\(/);
  const vectors = readFileSync(new URL("../vectors/phase5-canonicalization.json", import.meta.url), "utf8");
  const result = await runInNewContext(
    chunk.code +
      `
    (async()=>{
      const {positive,public_key}=JSON.parse(vectors);
      const {record,inputs}=positive[0];
      const job={job_id:"demo",state:"running",version:2,last_sequence:0};
      const next=api.acceptAgentStep(job,{job_id:"demo",revision:2,sequence:1,type:"proposed",timestamp_utc:"2026-06-09T16:00:00Z",step_id:"a",display_key:"review",surface:{tier:"structured_tool"},untrusted_sources:[]},new Map());
      const pending=api.validateStop(next,{job_id:"demo",job_revision:2,origin:"workspace",client_command_key:1,requested_at_utc:"2026-06-09T16:00:00Z"},0);
      let blocked=false;
      try {api.acceptEvent(pending.job,{job_id:"demo",revision:2,sequence:2,type:"resumed",timestamp_utc:"2026-06-09T16:00:00Z",step:"a",display_key:"review"})} catch {blocked=true}
      return blocked && next.last_sequence===1 && await api.computeActionInputsHash(inputs)===record.request.inputs_hash &&
        await api.computeApprovalDigest(record.request)===record.action_digest && await api.verifyApprovalRecord(record,public_key)
    })()`,
    { crypto: globalThis.crypto, TextEncoder, vectors },
    { contextCodeGeneration: { strings: false, wasm: false } },
  );
  assert.equal(result, true);
});
