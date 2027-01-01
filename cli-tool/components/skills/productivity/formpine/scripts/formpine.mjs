import { discover, pageText, placement } from "./project-context.mjs";
import { propose, diagnose } from "./insights.mjs";
const helpers = {
  discover_project: discover,
  extract_page: pageText,
  plan_integration: placement,
  propose_form: propose,
  diagnose_conversion: diagnose,
};
import { saveQr } from "./qr.mjs";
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
  let qrDirectory;
  if (args[0] === "--save-qr") {
    check(
      [
        "create_preview",
        "publish_form",
        "get_share_kit",
        "get_qr_code",
      ].includes(action) && args[1],
      "Pass an existing output directory",
    );
    qrDirectory = args[1];
    args.splice(0, 2);
  }
  let profile;
  if (action !== "login" && args[0] === "--profile") {
    profile = args[1];
    check(Object.hasOwn(config.profiles, profile), "Unknown task profile");
    args.splice(0, 2);
  }
  data = input();
  if (Object.hasOwn(helpers, action)) return print(helpers[action](data));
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
    [
      "list_form_versions",
      "review_form_change",
      "apply_form_change",
      "get_delivery_status",
      "connect_webhook",
      "verify_submission",
    ].includes(action)
  ) {
    check(config.id.test(data?.id), "Select a form ID");
    if (action === "connect_webhook") {
      check(
        data.confirmed === true &&
          typeof data.testOnly === "boolean" &&
          data.confirmedHost &&
          !data.secret &&
          !data.target,
        "Confirm recipient and set FORMPINE_WEBHOOK_URL and FORMPINE_WEBHOOK_SECRET locally",
      );
      data.secret = process.env.FORMPINE_WEBHOOK_SECRET;
      data.target = process.env.FORMPINE_WEBHOOK_URL;
      check(
        data.secret?.length >= 16 &&
          data.target &&
          new URL(data.target).hostname === data.confirmedHost,
        "Check webhook environment and approved host",
      );
    }
    if (action === "apply_form_change")
      check(
        data.confirmed === true &&
          data.confirmedTitle &&
          data.review &&
          data.revision,
        "Confirm the exact reviewed change",
      );
  } else if (action === "update_form") {
    check(data && typeof data === "object", "Supply a patch");
    const { id, revision, ...patch } = data;
    check(
      typeof id === "string" &&
        config.id.test(id) &&
        Number.isSafeInteger(revision) &&
        revision > 0,
      "Supply the current form ID and revision",
    );
    check(
      !("language" in patch) &&
        !("requestId" in patch) &&
        Object.keys(patch).length,
      "Use title, intro, embed or a complete fields array",
    );
    validate({
      title: "Validation",
      fields: [{ label: "Validation", type: "text", required: false }],
      ...patch,
    });
  } else if (
    action === "validate" ||
    action === "create_form" ||
    action === "draft_support"
  ) {
    validate(data);
    if (action === "validate") return print({ valid: true, local: true });
    if (action === "draft_support")
      return print({ state: "Local draft", ...data });
    data.requestId ??= randomUUID();
  } else if (!noInput.includes(action)) {
    const fields = config.inputs[action];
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
    if (fields.includes("days"))
      check([1, 7, 30, 90].includes(data.days), "Choose 1, 7, 30 or 90 days");
    if (fields.includes("offset"))
      check(
        Number.isSafeInteger(data.offset) && data.offset >= 0,
        "Invalid offset",
      );
    if (action === "create_preview")
      check(
        Number.isSafeInteger(data.revision) && data.revision > 0,
        "Current revision required",
      );
    else if (fields.includes("revision"))
      check(
        Number.isSafeInteger(data.revision) &&
          data.revision > 0 &&
          typeof data.confirmedTitle === "string" &&
          data.confirmedTitle.trim(),
        "Review the exact current revision and title",
      );
  }
  try {
    const client = createClient(config);
    const result = await client(
      action === "list_page" ? config.list : action,
      data,
      profile,
    );
    if (qrDirectory) {
      try {
        result.files = await saveQr(result, qrDirectory);
      } catch {
        result.downloadWarning =
          "Use the returned QR URLs. Do not repeat the original action.";
      }
    }
    print(result);
  } catch (e) {
    throw Error(safeMessage(e));
  }
}
main().catch((e) => {
  console.error(
    JSON.stringify({
      error: e.code ? "Cannot read input or bundled file" : e.message,
      requestId:
        action === "create_form" && config.id.test(String(data?.requestId))
          ? data.requestId
          : undefined,
    }),
  );
  process.exitCode = 1;
});
