import { discover, pageText, placement } from "./project-context.mjs";
import { report, suggest } from "./quality.mjs";
const helpers = {
  discover_project: discover,
  extract_page: pageText,
  plan_integration: placement,
  quality_report: report,
  suggest_answers: suggest,
};
import { permissions } from "./permissions.mjs";
import { planProject } from "./project.mjs";
import { createClient, safeMessage } from "./client.mjs";
import { validate, config } from "./schema.mjs";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
const [action, ...args] = process.argv.slice(2);
const noInput = [
  "discover_project",
  "login",
  "logout",
  "status",
  "capabilities",
  "doctor",
  "examples",
  config.list,
];
const commands = [
  ...Object.keys(helpers).filter((k) => k !== "discover_project"),
  "plan_project",
  ...Object.keys(permissions),
  ...noInput,
  "validate",
  ...Object.keys(config.inputs),
];
let data = {};
const print = (v) => console.log(JSON.stringify(v));
function check(ok, msg) {
  if (!ok) throw new Error(msg);
}
function input() {
  if (action === "login" && args.length) {
    check(
      args.length === 2 && args[1],
      "Choose --profile NAME or --scopes a,b",
    );
    if (args[0] === "--profile" && Object.hasOwn(config.profiles, args[1]))
      return { profile: args[1] };
    if (args[0] === "--scopes") {
      const scopes = args[1].split(",");
      check(
        scopes.every((s) => config.scopes.includes(s)) &&
          new Set(scopes).size === scopes.length,
        "Unknown or duplicate scopes",
      );
      return { scopes };
    }
    throw Error(
      "Unknown profile. Choose " + Object.keys(config.profiles).join(", "),
    );
  }
  if (noInput.includes(action)) {
    check(!args.length, "No arguments expected");
    return {};
  }
  if (!args.length || args[0] === "--file") {
    check(!args.length || args.length === 2, "Use --file PATH");
    check(
      args.length || !process.stdin.isTTY,
      "Provide JSON on stdin or --file PATH",
    );
    const raw = readFileSync(args[1] ?? 0, "utf8");
    check(Buffer.byteLength(raw) < 131072, "Input too large");
    try {
      return JSON.parse(raw);
    } catch {
      throw Error("Expected one JSON object");
    }
  }
  const obj = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i].slice(2);
    check(
      ["--id", "--days", "--offset"].includes(args[i]) &&
        args[i + 1] &&
        !Object.hasOwn(obj, flag),
      "Use --id, --days, --offset or a JSON file",
    );
    obj[flag] = flag === "id" ? args[i + 1] : Number(args[i + 1]);
  }
  return obj;
}
async function main() {
  if (!action || action === "--help")
    return print({
      commands,
      profiles: config.profiles,
      scopes: config.scopes,
      usage:
        "JSON on stdin, --file PATH, or --id ID [--days N]. See references/commands.md",
    });
  check(commands.includes(action), "Unknown command. See --help");
  let profile;
  if (action !== "login" && args[0] === "--profile") {
    profile = args[1];
    check(Object.hasOwn(config.profiles, profile), "Unknown task profile");
    args.splice(0, 2);
  }
  data = input();
  if (Object.hasOwn(helpers, action)) return print(helpers[action](data));
  if (action === "plan_project") return print(planProject(data));

  if (action === "examples")
    return print(
      readdirSync(new URL("../examples/", import.meta.url))
        .filter((x) => x.endsWith(".json"))
        .sort(),
    );
  if (action === "doctor") {
    const mac = process.platform === "darwin";
    const has = (path) =>
      spawnSync("/bin/sh", ["-c", 'command -v "$1"', "sh", path]).status === 0;
    const checks = {
      node18: Number(process.versions.node.split(".")[0]) >= 18,
      desktop: ["darwin", "linux"].includes(process.platform),
      browserLauncher: has(mac ? "open" : "xdg-open"),
      credentialTool: has(mac ? "/usr/bin/security" : "secret-tool"),
    };
    return print({
      checks,
      toolsFound: Object.values(checks).every(Boolean),
      note: "Only executable availability checked. Login requires a desktop browser and unlocked credential store.",
    });
  }
  if (
    action === "validate" ||
    action === "create_form" ||
    action === "draft_support"
  ) {
    validate(data);
    if (action === "validate") return print({ valid: true, local: true });
    if (action === "draft_support")
      return print({ state: "Local draft", ...data });
    data.requestId ??= randomUUID();
  } else if (Object.hasOwn(permissions, action)) {
    check(
      data &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        Buffer.byteLength(JSON.stringify(data)) <= 65000,
      "Supply a bounded JSON object",
    );
    if (action === "create_site") {
      data.requestId ??= randomUUID();
      check(
        typeof data.title === "string" && data.title.trim(),
        "Supply a site title",
      );
    } else
      check(
        typeof data.id === "string" && config.id.test(data.id),
        "Use an owned site ID",
      );
    if (
      [
        "create_site",
        "update_site",
        "learn_site",
        "delete_knowledge",
        "restore_knowledge",
        "rollback_knowledge",
        "configure_checks",
        "analyze_conversations",
        "publish_knowledge",
        "update_widget_config",
        "add_origin",
        "remove_origin",
      ].includes(action) ||
      data.model
    )
      check(
        data.confirmed === true,
        "Get explicit approval before this action",
      );
    if (data.model) check(data.acceptQuota === true, "Confirm AI usage first");
    if (
      permissions[action].includes("knowledge:write") ||
      ["publish_knowledge", "update_widget_config", "update_site"].includes(
        action,
      )
    )
      check(
        Number.isSafeInteger(data.rev) && data.rev >= 0,
        "Read the latest site revision",
      );
    if (action === "publish_knowledge")
      check(
        /^[a-f0-9]{64}$/.test(data.review),
        "Review the exact draft diff first",
      );
  } else if (!noInput.includes(action)) {
    const fields = [...config.inputs[action]];
    if (action === "get_install" && data?.lang !== undefined) {
      check(
        ["en", "zh", "es", "pt-BR", "ja", "de", "fr"].includes(data.lang),
        "Choose a supported visitor language",
      );
      fields.push("lang");
    }
    check(
      data &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        Object.keys(data).length === fields.length &&
        fields.every((f) => Object.hasOwn(data, f)),
      "Expected fields: " + fields.join(", "),
    );
    if (fields.includes("id"))
      check(
        typeof data.id === "string" && config.id.test(data.id),
        "Invalid ID",
      );
    if (action === "sync_preview") {
      check(
        data.confirmed === true,
        "Get explicit permission for the preview upload",
      );
      validate(data.draft);
      check(
        !data.draft.faq.some((item) => /illustrative only/i.test(item.source)),
        "Replace illustrative sources with approved evidence",
      );
      check(
        Buffer.byteLength(JSON.stringify(data)) <= 60000,
        "Shorten the preview",
      );
    }
    if (fields.includes("days"))
      check([1, 7, 30, 90].includes(data.days), "Choose 1, 7, 30 or 90 days");
    if (fields.includes("offset"))
      check(
        Number.isSafeInteger(data.offset) && data.offset >= 0,
        "Invalid offset",
      );
  }
  try {
    const client = createClient(config);
    print(
      await client(
        action === "list_page" ? config.list : action,
        data,
        profile,
      ),
    );
  } catch (e) {
    throw Error(safeMessage(e));
  }
}
main().catch((e) => {
  console.error(
    JSON.stringify({
      error: e.code ? "Cannot read input or bundled file" : e.message,
      requestId:
        action === "create_site" &&
        /^[a-f0-9-]{36}$/.test(String(data?.requestId))
          ? data.requestId
          : undefined,
    }),
  );
  process.exitCode = 1;
});
