import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "./index.ts";

const target = {
  app_id: "Example.Editor", control_type: "Edit", automation_id: "searchBox",
  name_path: ["Toolbar", "Search"], is_password: false, protected: false,
};
const slot = { name: "query", type: "string" };
const step = { target, action: "set_value", slot };
const book = { playbook_id: "demo", version: 1, name: "Search", steps: [step] };

test("semantic SOPs exclude pixels, captured values and protected targets", () => {
  parse("Playbook", book);
  for (const bad of [
    { x: 1, y: 2 }, { ...target, x: 1 }, { ...target, screenshot: "pixels" },
    { ...target, is_password: true }, { ...target, protected: true },
    { ...target, automation_id: "PasswordBox" }, { ...target, automation_id: "" },
  ]) assert.throws(() => parse("UIAStep", { ...step, target: bad }));
  assert.throws(() => parse("UIAStep", { ...step, value: "secret" }));
  assert.throws(() => parse("Playbook", { ...book, steps: [] }));
});

test("slots have bounded identifiers and closed types without recorded defaults", () => {
  for (const type of ["string", "integer", "boolean"]) parse("VariableSlot", { ...slot, type });
  for (const bad of [null, {}, { ...slot, name: "9" }, { ...slot, type: "password" },
    { ...slot, default: "raw" }]) assert.throws(() => parse("UIAStep", { ...step, slot: bad }));
  assert.throws(() => parse("UIAStep", { target, action: "set_value" }));
});

test("dry runs cannot claim execution or preapprove edits", () => {
  const item = { step, resolution: "resolved", requires_approval: true };
  const preview = { playbook_id: "demo", version: 1, state: "ready", steps: [item] };
  parse("DryRunPreview", preview);
  assert.throws(() => parse("DryRunPreview", { ...preview, executed: true }));
  for (const change of [{ resolution: "executed" }, { requires_approval: false }])
    assert.throws(() => parse("DryRunPreview", { ...preview, steps: [{ ...item, ...change }] }));
});

test("the shared contract enforces compatible UIA actions before recording or preview", () => {
  for (const [action, control_type] of [
    ["invoke", "MenuItem"], ["select", "ListItem"], ["toggle", "CheckBox"], ["focus", "Edit"],
  ]) parse("UIAStep", { target: { ...target, control_type }, action });
  for (const invalid of [
    { target, action: "toggle" },
    { target, action: "invoke" },
    { target, action: "select" },
    { ...step, target: { ...target, control_type: "Button" } },
  ]) {
    assert.throws(() => parse("UIAStep", invalid));
    assert.throws(() => parse("Playbook", { ...book, steps: [invalid] }));
    assert.throws(() => parse("DryRunPreview", {
      playbook_id: "demo", version: 1, state: "ready",
      steps: [{ step: invalid, resolution: "resolved", requires_approval: true }],
    }));
  }
});
