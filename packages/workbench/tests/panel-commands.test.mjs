import assert from "node:assert/strict";
import test from "node:test";
import { CommandRegistry } from "../src/registries.ts";
import { registerPanelCommands } from "../src/panelCommands.ts";

test("Workbench panel commands preserve order, titles, destinations and navigation opt-in", () => {
  const expected = [
    ["doctype-builder", "DocType Builder"],
    ["permissions", "Phân quyền RBAC"],
    ["data-operations", "Tác vụ dữ liệu"],
    ["reports", "Báo cáo & Dashboard"],
    ["workflow-designer", "Workflow Designer"],
    ["notifications-jobs", "Thông báo & Jobs"],
    ["plugins", "Plugin Manager"],
    ["platform-admin", "Quản trị nền tảng"],
    ["outbox", "Outbox Events"],
  ];
  const registry = new CommandRegistry();
  const opened = [];
  registerPanelCommands(registry, (...args) => opened.push(args));
  const commands = registry.list();
  assert.deepEqual(commands.map(c => c.id), expected.map(([id]) => "workbench:" + id));
  assert.deepEqual(commands.filter(c => c.navigation).map(c => c.id),
    ["workbench:reports", "workbench:notifications-jobs"]);
  assert.deepEqual(registry.search("phan quyen").map(c => c.id), ["workbench:permissions"]);
  for (const command of commands) assert.equal(registry.execute(command.id), true);
  assert.equal(registry.execute("workbench:unknown"), false);
  assert.deepEqual(opened, expected.map(([id, title]) => [id, title, id]));
});
