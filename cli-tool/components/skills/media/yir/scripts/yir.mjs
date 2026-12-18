#!/usr/bin/env node
// Yir Standard API command line for agents. Zero dependencies, Node.js >= 18.
// Auth: YIR_API_KEY (required). Optional YIR_BASE_URL (default https://gateway.yir.ai; https only,
// plain http only for localhost, 127.0.0.1 or [::1]).
import { parseArgs } from "node:util";
import { readFile, writeFile, mkdir, stat, rm, rename, link } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";

const VERSION = "0.5.5";
const CONSOLE_URL = "https://yir.ai";
const BASE_URL = (process.env.YIR_BASE_URL || "https://gateway.yir.ai").trim().replace(/\/+$/, "");
// The API Key goes to BASE_URL on every request, so plain http is allowed only for a local gateway.
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const REQUEST_TIMEOUT_MS = 30000;
// Upper bound for --timeout (24 h): the wait loop needs a finite deadline.
const MAX_TIMEOUT_SEC = 86400;
// Positional arguments each command takes after its name; more is a usage error.
const ARITY = { models: 0, model: 1, quote: 1, image: 0, video: 0, audio: 0, music: 0, "3d": 0, job: 1, cancel: 1, batch: 1 };
const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);
const JOB_ID = /^[1-9][0-9]*$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const BATCH_STATE = ".yir-batch.json";
const PENDING_DIR = ".yir-pending";
const MEDIA_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav" };
const EXTENSIONS = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "image/svg+xml": ".svg",
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav", "model/gltf-binary": ".glb" };
const REF_ROLES = new Set(["reference_image", "first_frame", "keyframe", "last_frame", "reference_video", "reference_audio", "front_view", "left_view", "back_view", "right_view"]);
// 3D multiview roles: one front_view plus at least one other view of the same object.
const VIEW_ROLES = new Set(["front_view", "left_view", "back_view", "right_view"]);
const SUBJECT_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
// "audio" is the public name and "music" its permanent alias; internally the audio kind stays "music"
// because its requests carry operation generate_music.
const KINDS = ["image", "video", "music", "3d"];
const kindOf = name => (name === "audio" ? "music" : name);
const DEFAULT_TIMEOUT = { image: 600, video: 1800, music: 900, "3d": 1800 };
// Contract operations each command accepts: the audio endpoints run music, sound-effect and text-to-speech models.
const OPERATIONS = { image: ["generate_image"], video: ["generate_video"], music: ["generate_music", "generate_sound_effect", "generate_speech"], "3d": ["generate_3d"] };
// Audio endpoints are /v1/audio/..., 3D is /v1/3d/...; image and video are /v1/images/... and /v1/videos/...
const endpoint = kind => `/v1/${kind === "music" ? "audio" : kind === "3d" ? "3d" : `${kind}s`}`;
// 3D flags and the contract parameters they set.
const FLAGS_3D = { texture: "texture", pbr: "pbr", "face-limit": "face_limit", topology: "topology" };

const HELP = `yir ${VERSION} - Yir image, video, audio and 3D jobs (https://gateway.yir.ai Standard API)

Usage:
  node yir.mjs models [--type image|video|audio|3d] List model IDs, input modes and labels
  node yir.mjs model <creator/model>                Parameters, defaults and per-spec prices
  node yir.mjs quote <image|video|audio|3d> [generation options]
                                                    Price and supply check; creates no Job, charges nothing
  node yir.mjs image  --model M --prompt P [options] Text-to-image, or image edit with --image
  node yir.mjs video  --model M --prompt P [options] Text/image/reference-to-video
  node yir.mjs audio  --model M --prompt P [--lyrics-file F | -p instrumental=true | -p lyrics_optimizer=true]
                    [--duration SEC] [--ref reference_audio=PATH|URL]
                                                    Song, instrumental, sound effect or speech (mp3/wav; Suno saves
                                                    two tracks). With --ref, a Suno cover of that song in the
                                                    --prompt style. \`music\` is the old name and still works
  node yir.mjs 3d     --model M (--prompt P | --image PATH|URL | --ref front_view=... --ref back_view=...)
                    [--texture none|standard|hd] [--pbr] [--face-limit N] [--topology triangle|quad]
                                                    Text-to-3D, image-to-3D or multiview-to-3D; saves one .glb
  node yir.mjs batch <plan.json> [--max-total USD] [--concurrency N] [--dry-run]
                                                    Run many image/video/audio/3d jobs from a plan; re-run resumes
  node yir.mjs job <id> [--wait] [--download] [--out DIR]
                                                    Job status, billing and result links
  node yir.mjs cancel <id>                          Request cancellation

Generation options:
  --model, -m ID            Model ID from \`models\` (e.g. openai/gpt-image-2)
  --prompt P                Prompt text
  --param, -p key=value     Model parameter, repeatable (resolution=1K, aspect_ratio=16:9,
                            duration=5, generate_audio=false, size=1024x1024, fps=24). Missing required parameters
                            are filled with the model's defaults.
  --image PATH|URL          Shorthand reference: reference_image for image and 3d, first_frame for video
  --ref role=PATH|URL       Reference with explicit role, repeatable. Roles: reference_image,
                            first_frame, keyframe, last_frame, reference_video, reference_audio
                            reference_image@NAME=PATH groups photos into character NAME (models
                            listing "subjects" under model <id>); write @NAME in the prompt.
                            reference_audio@NAME=PATH is NAME's voice, or a standalone voice when
                            NAME has no photos (models listing "voices"); reference_video@NAME=PATH
                            makes NAME a video character (models listing "video characters").
                            audio: one reference_audio=PATH|URL is the source song of a cover
                            (Suno, up to 8 minutes; lyrics rules as for a new song).
                            3d: one reference_image=PATH|URL (image-to-3D), or front_view plus
                            at least one of left_view, back_view, right_view (multiview); no prompt.
                            Local files are uploaded through the Files API first.
  --upscale                 Image: enlarge 1-14 --image inputs, one output each, no --prompt
                            (models whose \`model <id>\` lists the upscale input mode; -p resolution=2K|4K|8K).
  --lyrics TEXT             Music: song lyrics (lines separated by newlines, [Verse]/[Chorus] tags allowed)
  --lyrics-file PATH        Music: read the lyrics from a UTF-8 text file
                            Vocal music needs lyrics unless lyrics_optimizer=true writes them;
                            instrumental=true takes no lyrics. Sound effects take no lyrics.
  --duration SEC            Same as -p duration=SEC (video length; music/sound-effect length on
                            length-priced models such as ElevenLabs)
  --texture T               3d: none (untextured mesh), standard or hd; same as -p texture=T
  --pbr                     3d: PBR maps on top of base color (needs a texture); -p pbr=false turns
                            off a model default of true
  --face-limit N            3d: target face count (range and default per model)
  --topology T              3d: triangle or quad (where the model offers it)
  --routing JSON            Optional routing override, e.g. '{"preference":"speed"}'.
                            Keys: only, variants, preference, fallback, fidelity, accelerate.
                            Default: let Yir route.
                            fidelity: genuine (default unless your routing profile says
                            otherwise), original (only native channels; for showcase or
                            published assets) or any.
                            accelerate: true (default) moves a stalled image attempt to the
                            next channel; false waits for the first channel.
  --max-cost USD            Cap the Job's total charge (e.g. 0.20)
  --out DIR                 Result directory (default ./yir-output)
  --name STEM               Result file name without extension (default yir-<job id>)
  --no-wait                 Submit and print the Job ID without polling
  --timeout SEC             Max wait (default 600 image, 1800 video, 900 audio, 1800 3d)
  --json                    models/model: print raw JSON

Batch options:
  --max-total USD           Stop submitting once quoted + charged spend would pass this amount
  --concurrency N           Jobs in flight at once (default 3)
  --dry-run                 Quote every job and print the total; submits nothing
  --retry-failed            Re-submit jobs that failed in an earlier run (default: keep the failure)

Output: quote/image/video/audio/3d/job/cancel/batch print one JSON object on stdout; progress goes to stderr.
Generation and batch commands write a <name>.json sidecar next to each saved result with model, prompt,
parameters, references, channel, Job ID and charge (plus lyrics and measured duration for audio, face
count for 3d). \`job <id> --download\` saves the result again, but its sidecar has only the Job's own
fields: the original prompt, parameters and references are not recoverable from the Job ID.
Errors: API failures print {"error": {...}, "hint": ...} on stdout and exit 1; local failures (upload,
download, files) print "error: ..." on stderr and exit 1; usage and configuration errors exit 2.
batch lists plan problems (including quote errors) on stderr with exit 2; per-job failures are in jobs[].error.
Exit codes: 0 ok, 1 API or job failure (including a succeeded Job with no result file saved), 2 usage
error, 3 wait timed out (job still running).
Environment: YIR_API_KEY (create one in the Console at ${CONSOLE_URL}), YIR_BASE_URL (optional; must be
https, plain http only for localhost, 127.0.0.1 or [::1]).
`;

class UsageError extends Error {}
class APIError extends Error {
  constructor(status, body, retryAfter) {
    const err = body && typeof body === "object" && body.error && typeof body.error === "object" ? body.error : {};
    super(err.message || (typeof body === "string" && body ? body.slice(0, 500) : `HTTP ${status}`));
    this.status = status;
    this.code = err.code || "http_error";
    this.retryable = err.retryable ?? false;
    this.action = err.action;
    this.requestId = body && typeof body === "object" ? body.request_id : undefined;
    // Retry-After of a 429 YIR_RATE_LIMITED (per-API-key requests per minute), in ms.
    const seconds = Number.parseInt(retryAfter ?? "", 10);
    this.retryAfterMs = seconds > 0 ? Math.min(seconds, 60) * 1000 : undefined;
    // Uncapped, for the hint of a 422 YIR_NO_EXECUTABLE_ROUTE during a channel outage (minutes, not seconds).
    this.retryAfterSec = seconds > 0 ? seconds : undefined;
  }
}

const log = msg => process.stderr.write(`${msg}\n`);
const print = obj => process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function apiKey() {
  const key = (process.env.YIR_API_KEY || "").trim();
  if (!key) throw new UsageError(`YIR_API_KEY is not set. Create an API Key in the Yir Console (${CONSOLE_URL}) and export YIR_API_KEY.`);
  return key;
}

// Checked before the first request, so a misconfigured YIR_BASE_URL never receives the API Key.
function gatewayBase() {
  let url;
  // The value is never echoed: it may carry credentials.
  try { url = new URL(BASE_URL); } catch { throw new UsageError("YIR_BASE_URL is not a valid URL; expected e.g. https://gateway.yir.ai"); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
    throw new UsageError(`YIR_BASE_URL must use https:// (plain http:// is allowed only for localhost, 127.0.0.1 or [::1]); got ${url.protocol}//${url.host}. Unset it to use https://gateway.yir.ai`);
  }
  // Checked on the raw string: an empty trailing ? or # parses as no query, but would swallow the appended API path.
  if (url.username || url.password || /[?#]/.test(BASE_URL)) throw new UsageError("YIR_BASE_URL must not contain credentials, a query or a fragment");
  return BASE_URL;
}

async function api(method, path, { body, headers = {}, holdMs = 0 } = {}) {
  const res = await fetch(`${gatewayBase()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey()}`, "User-Agent": `yir-skill/${VERSION}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS + holdMs),
  });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* keep text */ }
  if (!res.ok) throw new APIError(res.status, data, res.headers.get("retry-after"));
  if (typeof data !== "object" || data === null) throw new Error(`invalid response from ${method} ${path}`);
  return data;
}

// Submits retry on transport errors with the same Idempotency-Key, so a lost response never creates a second Job.
async function submit(path, body, key = randomUUID()) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await api("POST", path, { body, headers: { "Idempotency-Key": key } });
    } catch (e) {
      const transient = !(e instanceof APIError) || e.status >= 500 || e.code === "YIR_RATE_LIMITED";
      if (!transient || attempt >= 3) throw e;
      log(`submit attempt ${attempt} failed (${e.code || e.message}); retrying with the same idempotency key`);
      await sleep(Math.max(2000 * attempt, e.retryAfterMs ?? 0));
    }
  }
}

function modelPath(id) {
  const parts = String(id || "").trim().split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new UsageError(`model must look like creator/model, got "${id}"`);
  return parts.map(encodeURIComponent).join("/");
}

function coerce(v) {
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (/^-?\d+\.\d+$/.test(v)) return Number(v);
  return v;
}

function parseParams(list = []) {
  const out = {};
  for (const item of list) {
    const i = item.indexOf("=");
    if (i < 1) throw new UsageError(`--param expects key=value, got "${item}"`);
    out[item.slice(0, i).trim()] = coerce(item.slice(i + 1).trim());
  }
  return out;
}

function parseRefs(operation, values) {
  const refs = [];
  if (operation === "generate_music" && values.image?.length) throw new UsageError("audio takes no --image; a cover takes one --ref reference_audio=PATH|URL");
  for (const src of values.image || []) refs.push({ role: operation === "generate_image" || operation === "generate_3d" ? "reference_image" : "first_frame", src });
  for (const item of values.ref || []) {
    const i = item.indexOf("=");
    const [role, subject, extra] = (i > 0 ? item.slice(0, i) : "").split("@");
    if (!REF_ROLES.has(role) || extra !== undefined) throw new UsageError(`--ref expects role=PATH|URL with role in ${[...REF_ROLES].join(", ")}, got "${item}"`);
    if (subject !== undefined && ((role !== "reference_image" && role !== "reference_audio" && role !== "reference_video") || !SUBJECT_NAME.test(subject))) {
      throw new UsageError(`--ref reference_image@NAME, reference_video@NAME or reference_audio@NAME=PATH needs NAME of letters, digits or _ starting with a letter (max 32), got "${item}"`);
    }
    refs.push({ role, src: item.slice(i + 1), ...(subject !== undefined ? { subject } : {}) });
  }
  if (operation === "generate_3d") {
    if (refs.some(r => (r.role !== "reference_image" && !VIEW_ROLES.has(r.role)) || r.subject !== undefined)) {
      throw new UsageError("3d takes --image / --ref reference_image=PATH|URL (one picture), or --ref front_view= plus left_view=, back_view= or right_view= (multiview)");
    }
  } else if (refs.some(r => VIEW_ROLES.has(r.role))) {
    throw new UsageError("front_view, left_view, back_view and right_view are 3d multiview roles");
  }
  // A cover (Suno) remakes exactly one source song.
  if (operation === "generate_music" && refs.length && (refs.length > 1 || refs[0].role !== "reference_audio" || refs[0].subject !== undefined)) {
    throw new UsageError("audio takes one --ref reference_audio=PATH|URL (the source song for a cover)");
  }
  return refs;
}

function inputMode(operation, refs) {
  if (!refs.length) return "text";
  if (operation === "generate_music") return "reference";
  if (operation === "generate_image") return "image";
  if (operation === "generate_3d") {
    const views = refs.filter(r => VIEW_ROLES.has(r.role)).length;
    if (views && views !== refs.length) throw new UsageError("3d multiview takes only front_view/left_view/back_view/right_view, not reference_image");
    if (!views && refs.length > 1) throw new UsageError("image-to-3D takes exactly one reference_image; for several views use --ref front_view=... --ref back_view=...");
    return views ? "multiview" : "image";
  }
  const framed = refs.some(r => r.role === "first_frame" || r.role === "keyframe" || r.role === "last_frame");
  // A frame input may carry one driving audio (lip sync, e.g. alibaba/wan-2.7); other reference_* roles need reference mode.
  const referenced = refs.some(r => r.role.startsWith("reference_") && !(framed && r.role === "reference_audio"));
  if (framed && referenced) throw new UsageError("video references cannot mix first_frame/keyframe/last_frame with reference_image/reference_video roles");
  return framed ? "image" : "reference";
}

async function uploadLocal(path) {
  const full = resolve(path);
  const media_type = MEDIA_TYPES[extname(full).toLowerCase()];
  if (!media_type) throw new UsageError(`unsupported file type ${extname(full) || "(none)"}; use ${Object.keys(MEDIA_TYPES).join(" ")}`);
  const bytes = await readFile(full);
  if (!bytes.length) throw new UsageError(`file is empty: ${path}`);
  const meta = { name: basename(full), media_type, size: bytes.length };
  log(`uploading ${meta.name} (${meta.size} bytes)`);
  const created = await api("POST", "/v1/files", { body: { files: [meta], upload_mode: "multipart" }, headers: { "Idempotency-Key": randomUUID() } });
  let file = created.files?.[0];
  if (!file?.id) throw new Error("invalid upload plan response");
  if (file.status === "pending_upload") {
    const parts = file.upload?.parts || [];
    let offset = 0;
    for (const part of parts) {
      let res;
      try {
        // Signed storage URL: never send the API Key here.
        res = await fetch(part.url, { method: "PUT", body: bytes.subarray(offset, offset + part.size), redirect: "error" });
      } catch {
        throw new Error(`upload of ${meta.name} part ${part.part_number} failed (network error)`);
      }
      await res.body?.cancel();
      if (!res.ok) throw new Error(`upload of ${meta.name} part ${part.part_number} failed: HTTP ${res.status}`);
      offset += part.size;
    }
    if (offset !== bytes.length) throw new Error("upload plan does not cover the file");
    file = await api("POST", `/v1/files/${file.id}/complete`, { body: {} });
  }
  const deadline = Date.now() + 300000;
  while (file.status !== "ready") {
    if (file.status === "failed" || file.status === "expired") throw new Error(`input file ${meta.name} is ${file.status}`);
    if (Date.now() > deadline) throw new Error(`input file ${meta.name} not ready after 300s`);
    await sleep(500);
    file = await api("GET", `/v1/files/${file.id}`);
  }
  log(`uploaded ${meta.name} as ${file.id} (reusable until it expires)`);
  return file.id;
}

async function resolveRefs(refs) {
  const out = [];
  for (const { role, src, subject } of refs) {
    const extra = subject ? { subject } : {};
    if (/^https:\/\//i.test(src)) out.push({ role, url: src, ...extra });
    else if (/^file_[0-9a-f-]{36}$/.test(src)) out.push({ role, file_id: src, ...extra });
    else {
      try { await stat(src); } catch { throw new UsageError(`reference not found: ${src} (use a local path, an https URL or a file_ id)`); }
      out.push({ role, file_id: await uploadLocal(src), ...extra });
    }
  }
  return out;
}

async function getContract(model) {
  const data = await api("GET", `/v1/models/${modelPath(model)}?view=contract`);
  return data.model || data;
}

// Reference roles and counts from the contract's input constraints, checked before quoting (3D).
function checkReferences(model, mode, c, refs) {
  if (!c) return;
  const roles = refs.map(r => r.role);
  const bad = roles.find(r => c.allowed_reference_roles && !c.allowed_reference_roles.includes(r));
  if (bad) throw new UsageError(`${model} ${mode} input does not take role ${bad}; roles: ${(c.allowed_reference_roles || []).join(", ")}`);
  for (const r of c.required_reference_roles || []) if (!roles.includes(r)) throw new UsageError(`${model} ${mode} input needs --ref ${r}=PATH|URL`);
  for (const [r, n] of Object.entries(c.reference_counts_by_role || {})) {
    const count = roles.filter(x => x === r).length;
    if ((n.minimum !== undefined && count < n.minimum) || (n.maximum !== undefined && count > n.maximum)) throw new UsageError(`${model} ${mode} input takes ${n.minimum ?? 0}-${n.maximum ?? ""} ${r}, got ${count}`);
  }
  if ((c.min_references !== undefined && refs.length < c.min_references) || (c.max_references !== undefined && refs.length > c.max_references)) {
    throw new UsageError(`${model} ${mode} input takes ${c.min_references ?? 0}-${c.max_references ?? ""} references, got ${refs.length}`);
  }
}

// 3D flags merged into the parameters; each may be given once, as a flag or as -p.
function with3DFlags(operation, values, params) {
  const given = Object.keys(FLAGS_3D).filter(k => values[k] !== undefined);
  if (!given.length) return params;
  if (operation !== "generate_3d") throw new UsageError("--texture, --pbr, --face-limit and --topology apply to 3d only");
  const out = { ...params };
  for (const flag of given) {
    const name = FLAGS_3D[flag];
    if (out[name] !== undefined) throw new UsageError(`use --${flag} or -p ${name}=, not both`);
    if (flag === "face-limit" && !/^[1-9]\d*$/.test(values[flag])) throw new UsageError("--face-limit must be a positive whole number");
    out[name] = flag === "face-limit" ? Number(values[flag]) : values[flag];
  }
  return out;
}

// Fills required parameters the caller omitted with the model contract defaults. Returns the contract
// operation too: the audio command runs generate_music, generate_sound_effect and generate_speech models.
async function withDefaults(model, operation, mode, params, refs = []) {
  const contract = await getContract(model);
  const accepted = OPERATIONS[operation.replace("generate_", "")] || [operation];
  const ops = (contract.operations || []).filter(o => accepted.includes(o.operation));
  if (!ops.length) throw new UsageError(`${model} does not support ${operation.replace("generate_", "")} generation; run \`models\``);
  const op = ops.find(o => (o.input_modes || []).includes(mode));
  if (!op) throw new UsageError(`${model} ${operation} supports input modes ${ops.flatMap(o => o.input_modes).join(", ")}, not "${mode}"`);
  if (op.operation === "generate_3d") checkReferences(model, mode, op.input_constraints?.[mode], refs);
  const rules = new Map((op.parameters || []).map(p => [p.name, p]));
  for (const [name, value] of Object.entries(params)) {
    const p = rules.get(name);
    if (!p) throw new UsageError(`${model} (${mode} input) has no parameter "${name}"; allowed: ${[...rules.keys()].join(", ")}`);
    if (p.values && !p.values.includes(value)) throw new UsageError(`${name}=${JSON.stringify(value)} is not allowed for ${model}; values: ${JSON.stringify(p.values)}`);
    if (typeof value === "number" && ((p.minimum !== undefined && value < p.minimum) || (p.maximum !== undefined && value > p.maximum))) {
      throw new UsageError(`${name}=${value} is outside ${p.minimum ?? ""}..${p.maximum ?? ""} for ${model}`);
    }
  }
  const out = { ...params };
  for (const p of rules.values()) if (p.required && out[p.name] === undefined && p.default !== undefined) out[p.name] = p.default;
  return { parameters: out, operation: op.operation };
}

async function buildRequest(operation, values, params = parseParams(values.param)) {
  if (!values.model) throw new UsageError("--model is required (see `models`)");
  const refs = parseRefs(operation, values);
  const layers = operation === "generate_image" && params.max_images !== undefined;
  if (layers && (refs.length !== 1 || refs[0].role !== "reference_image")) throw new UsageError("layer decomposition requires exactly one reference image");
  // Upscale (e.g. google/nano-banana-3): 1-14 images, one larger image per input, no prompt.
  const upscale = values.upscale === true;
  if (upscale) {
    if (operation !== "generate_image") throw new UsageError("--upscale is for image jobs");
    if (values.prompt !== undefined) throw new UsageError("--upscale takes no --prompt; it enlarges the images as they are");
    if (!refs.length || refs.length > 14 || refs.some(r => r.role !== "reference_image")) throw new UsageError("--upscale takes 1-14 images (--image or --ref reference_image=...)");
  }
  const mode = upscale ? "upscale" : layers ? "layer_decomposition" : inputMode(operation, refs);
  const imageTo3D = operation === "generate_3d" && mode !== "text";
  if (imageTo3D && values.prompt !== undefined) throw new UsageError(`3d ${mode} input takes no --prompt; the picture${mode === "multiview" ? "s describe" : " describes"} the object`);
  if ((!values.prompt || !values.prompt.trim()) && (operation !== "generate_video" || mode !== "image") && !imageTo3D && !layers && !upscale) throw new UsageError("--prompt is required");
  params = with3DFlags(operation, values, params);
  if (values.duration !== undefined) {
    if (params.duration !== undefined) throw new UsageError("use --duration or -p duration=, not both");
    params = { ...params, duration: coerce(String(values.duration)) };
  }
  const { parameters, operation: contractOperation } = await withDefaults(values.model, operation, mode, params, refs);
  if (contractOperation === "generate_3d" && parameters.texture === "none" && parameters.pbr === true) throw new UsageError("pbr=true needs a texture; drop --pbr or pick --texture standard");
  const lyrics = await readLyrics(contractOperation, values, parameters);
  const input = { type: mode, prompt: values.prompt, ...(lyrics ? { lyrics } : {}), ...(mode === "text" ? {} : { references: await resolveRefs(refs) }) };
  const body = { model: values.model, input, parameters };
  if (values.routing) {
    try { body.routing = JSON.parse(values.routing); } catch { throw new UsageError("--routing must be valid JSON"); }
  }
  return body;
}

// Music lyrics rules, checked before any request: instrumental takes no lyrics, lyrics_optimizer writes them,
// otherwise vocal music needs them. Sound effects take none. Per-model limits (e.g. ElevenLabs takes no
// custom lyrics) are left to the API.
async function readLyrics(operation, values, parameters) {
  if (values.lyrics !== undefined && values["lyrics-file"] !== undefined) throw new UsageError("use --lyrics or --lyrics-file, not both");
  let lyrics = values.lyrics;
  if (values["lyrics-file"] !== undefined) {
    try { lyrics = await readFile(values["lyrics-file"], "utf8"); } catch (e) { throw new UsageError(`cannot read lyrics file ${values["lyrics-file"]}: ${e.message}`); }
  }
  if (operation === "generate_speech") {
    if (lyrics !== undefined || parameters.instrumental !== undefined || parameters.lyrics_optimizer !== undefined || parameters.duration !== undefined) throw new UsageError("text-to-speech takes no lyrics, instrumental, lyrics_optimizer or duration; put the text to read aloud in --prompt and pick a voice with -p voice=ID");
    return undefined;
  }
  if (operation === "generate_sound_effect") {
    if (lyrics !== undefined || parameters.instrumental !== undefined || parameters.lyrics_optimizer !== undefined) throw new UsageError("sound effects take no lyrics, instrumental or lyrics_optimizer; describe the sound in --prompt");
    return undefined;
  }
  if (operation !== "generate_music") {
    if (lyrics !== undefined) throw new UsageError("--lyrics/--lyrics-file apply to music only");
    return undefined;
  }
  lyrics = lyrics?.replace(/\r\n?/g, "\n").trim() || undefined;
  if (parameters.instrumental === true && (lyrics || parameters.lyrics_optimizer === true)) throw new UsageError("instrumental=true takes no lyrics and no lyrics_optimizer");
  if (parameters.lyrics_optimizer === true && lyrics) throw new UsageError("lyrics_optimizer=true writes the lyrics from the prompt; omit --lyrics");
  if (!lyrics && parameters.instrumental !== true && parameters.lyrics_optimizer !== true) {
    throw new UsageError("vocal music needs --lyrics or --lyrics-file; or pass -p lyrics_optimizer=true to have lyrics written (extra charge), or -p instrumental=true for no vocals");
  }
  return lyrics;
}

// Yir price against the model maker's own list price for the same output (both output-only), so the user sees what
// the job would cost at the official API and how much Yir saves. Null when either side has no amount.
function vsOfficial(q) {
  const yir = Number(q.primary?.amount), official = Number(q.official?.amount);
  if (q.primary?.amount == null || q.official?.amount == null || !Number.isFinite(yir) || !Number.isFinite(official) || official <= 0) return null;
  return { official_usd: q.official.amount, official_is_estimate: q.official.kind === "estimate", yir_usd: q.primary.amount,
    saved_usd: (official - yir).toFixed(4), saved_percent: Math.round((1 - yir / official) * 100) };
}

function summarizeQuote(q) {
  return { model: q.model, operation: q.operation, input_mode: q.input_mode, parameters: q.parameters,
    currency: q.currency, price: q.primary, expected_amount: q.expected_amount, official_price: q.official, vs_official: vsOfficial(q),
    supply: q.supply, parameter_notices: q.parameter_notices, expires_at: q.expires_at };
}

function summarizeJob(job, paths = []) {
  const files = job.result?.availability === "available" ? job.result.files : [];
  return {
    id: job.id, status: job.status, model: job.model, final_provider: job.final_provider,
    error: job.error || undefined, cancellation: job.cancellation,
    charged_usd: job.billing?.total_charged_by_yir, billing: job.billing,
    result_availability: job.result?.availability,
    files: files.map((f, i) => ({ ...f, ...(paths[i] ? { path: paths[i] } : {}) })),
    parameter_notices: job.parameter_notices,
    created_at: job.created_at, completed_at: job.completed_at,
  };
}

async function waitForJob(id, timeoutSec) {
  const start = Date.now();
  let last = "";
  for (let poll = 0; ; poll++) {
    const remaining = timeoutSec * 1000 - (Date.now() - start);
    if (remaining <= 0) return null;
    const wait = Math.max(0, Math.min(20, Math.floor(remaining / 1000) - 1));
    const asked = Date.now();
    let status;
    try {
      status = await api("GET", `/v1/jobs/${id}/status${wait > 0 ? `?wait=${wait}` : ""}`, { holdMs: wait * 1000 });
    } catch (e) {
      if (e instanceof UsageError || (e instanceof APIError && !e.retryable && e.status < 500)) throw e;
      log(`status query failed (${e.code || e.message}); retrying`);
      await sleep(Math.min(e.retryAfterMs ?? 5000, Math.max(0, remaining)));
      continue;
    }
    if (status.status !== last) {
      log(`job ${id}: ${status.status} (${Math.round((Date.now() - start) / 1000)}s)`);
      last = status.status;
    }
    if (TERMINAL.has(status.status)) return api("GET", `/v1/jobs/${id}`);
    if (wait > 0 && Date.now() - asked >= (wait * 1000) / 2) continue;
    await sleep(poll < 6 ? 5000 : poll < 12 ? 10000 : 20000);
  }
}

async function download(job, outDir, stem = `yir-${job.id}`) {
  const files = job.result?.availability === "available" ? job.result.files : [];
  if (!files.length) return [];
  await mkdir(outDir, { recursive: true });
  const paths = [];
  for (const [i, f] of files.entries()) {
    // Signed result URL: fetched without the API Key.
    const res = await fetch(f.url, { redirect: "follow" });
    if (!res.ok) throw new Error(`download of result ${i + 1} failed: HTTP ${res.status}`);
    const ext = EXTENSIONS[f.media_type] || extname(new URL(f.url).pathname) || ".bin";
    const path = resolve(join(outDir, `${stem}${files.length > 1 ? `-${i + 1}` : ""}${ext}`));
    await writeFile(path, Buffer.from(await res.arrayBuffer()));
    paths.push(path);
    log(`saved ${path}${f.duration_ms ? ` (${(f.duration_ms / 1000).toFixed(1)}s)` : ""}`);
  }
  return paths;
}

// Sidecar next to the results: enough to reproduce the request and record where it ran and what it cost.
async function writeSidecar(job, outDir, stem, paths, request) {
  const meta = {
    job_id: job.id, status: job.status, model: job.model,
    ...(request ? { prompt: request.input.prompt, ...(request.input.lyrics ? { lyrics: request.input.lyrics } : {}), parameters: request.parameters, references: request.references, routing: request.routing } : {}),
    final_provider: job.final_provider, charged_usd: job.billing?.total_charged_by_yir, billing_status: job.billing?.status ?? "unknown",
    files: paths.map(p => basename(p)), created_at: job.created_at, completed_at: job.completed_at,
  };
  // Per-file grade from the gateway's C2PA and channel audit: whether this file is the model's own output.
  const graded = (job.result?.files || []).map((f, i) => f.fidelity && paths[i] ? { file: basename(paths[i]), ...f.fidelity } : null).filter(Boolean);
  if (graded.length) meta.fidelity = graded;
  // Measured playback length of audio results.
  const timed = (job.result?.files || []).map((f, i) => f.duration_ms && paths[i] ? { file: basename(paths[i]), duration_ms: f.duration_ms } : null).filter(Boolean);
  if (timed.length) meta.durations = timed;
  // Measured triangle count of 3D results.
  const meshes = (job.result?.files || []).map((f, i) => f.faces && paths[i] ? { file: basename(paths[i]), faces: f.faces } : null).filter(Boolean);
  if (meshes.length) meta.faces = meshes;
  await writeFile(resolve(join(outDir, `${stem}.json`)), `${JSON.stringify(meta, null, 2)}\n`);
}

async function save(job, outDir, stem, request) {
  if (job.status !== "succeeded") return [];
  const paths = await download(job, outDir, stem);
  if (paths.length) await writeSidecar(job, outDir, stem, paths, request);
  return paths;
}

async function finish(job, values, request) {
  const paths = await save(job, values.out || "yir-output", stemOf(values, job), request);
  const summary = summarizeJob(job, paths);
  if (job.status !== "succeeded") return print(summary), 1;
  if (paths.length) return print(summary), 0;
  // A succeeded Job whose result cannot be downloaded (expired, removed or empty) saved nothing: not a success.
  summary.message = `Job succeeded but no result file was saved: result availability is ${job.result?.availability ?? "unknown"}`
    + ` with ${job.result?.files?.length ?? 0} file(s). Resubmitting creates and bills a new Job; check \`node yir.mjs job ${job.id}\` first.`;
  print(summary);
  log(`error: ${summary.message}`);
  return 1;
}

function stemOf(values, job) {
  if (values.name === undefined) return `yir-${job.id}`;
  if (!NAME.test(values.name)) throw new UsageError("--name may use letters, digits, '.', '_' and '-' only");
  return values.name;
}

// What the sidecar records about the request: local reference paths as given, never uploaded file IDs only.
function requestRecord(body, refs) {
  return { input: { prompt: body.input.prompt, ...(body.input.lyrics ? { lyrics: body.input.lyrics } : {}) }, parameters: body.parameters, routing: body.routing,
    references: refs.length ? refs.map(r => ({ role: r.role, src: r.src, ...(r.subject ? { subject: r.subject } : {}) })) : undefined };
}

async function cmdModels(values) {
  const data = await api("GET", "/v1/models?include=parameters");
  if (values.json) return print(data), 0;
  const type = values.type && kindOf(values.type);
  if (type && !KINDS.includes(type)) throw new UsageError("--type must be image, video, audio or 3d");
  const want = type ? OPERATIONS[type] : null;
  for (const m of data.models || []) {
    const ops = (m.operations || []).filter(o => !want || want.includes(o.operation));
    if (!ops.length) continue;
    const modes = {};
    for (const o of ops) for (const m of o.input_modes) (modes[o.operation.replace("generate_", "")] ||= new Set()).add(m);
    const desc = Object.entries(modes).map(([k, v]) => `${k}[${[...v].join(",")}]`).join(" ");
    process.stdout.write(`${m.id}\t${desc}\t${m.locales?.en?.label || ""}\n`);
  }
  log("Next: `model <id>` for parameters and prices.");
  return 0;
}

async function cmdModel(id, values) {
  if (!id) throw new UsageError("usage: model <creator/model>");
  const [contract, detail] = await Promise.all([
    getContract(id),
    api("GET", `/v1/models/${modelPath(id)}`),
  ]);
  if (values.json) return print({ contract, detail }), 0;
  const out = [`${contract.id || id}  ${contract.locales?.en?.description || ""}`];
  for (const op of contract.operations || []) {
    out.push(`\n${op.operation}  input modes: ${op.input_modes.join(", ")}`);
    for (const [mode, c] of Object.entries(op.input_constraints || {})) {
      if (c.max_references) out.push(`  ${mode}: ${c.min_references}-${c.max_references} references, roles ${c.allowed_reference_roles.join(", ")}`);
      if (c.min_prompt_characters) out.push(`  ${mode}: prompt at least ${c.min_prompt_characters} characters after trimming`);
      if (c.max_prompt_characters) out.push(`  ${mode}: prompt up to ${c.max_prompt_characters} characters`);
      const s = c.subject_references;
      if (s) {
        const spec = [s.resolutions && `resolution ${s.resolutions.join("/")}`, s.aspect_ratios && `aspect_ratio ${s.aspect_ratios.join("/")}`,
          s.allowed_durations && `duration ${s.allowed_durations.join("/")}`].filter(Boolean).join(", ");
        out.push(`  ${mode} subjects: up to ${s.max_subjects} characters x ${s.min_images_per_subject}-${s.max_images_per_subject} photos (--ref reference_image@NAME=PATH, @NAME in prompt)${spec ? `; ${spec}` : ""}`);
        if (s.mixed) out.push(`  ${mode} subjects mix with plain references; reference counts are plain references plus subjects`);
        if (s.max_videos_per_subject) out.push(`  ${mode} video characters: up to ${s.max_video_subjects} (--ref reference_video@NAME=PATH, one clip each, no photos)`);
        if (s.max_audios_per_subject) out.push(`  ${mode} voices: ${s.max_audios_per_subject} per character, up to ${s.max_audio_only_subjects || 0} standalone (--ref reference_audio@NAME=PATH)`);
      }
    }
    out.push("  parameters:");
    for (const p of op.parameters || []) {
      const range = (p.values ? `values ${JSON.stringify(p.values)}` : `${p.minimum ?? ""}..${p.maximum ?? ""}`) + (p.string_values ? ` or ${JSON.stringify(p.string_values)}` : "");
      out.push(`    ${p.name} (${p.type}${p.required ? ", required" : ""}) ${range}${p.default !== undefined ? ` default ${JSON.stringify(p.default)}` : ""}`);
    }
  }
  out.push("\nlisted prices (USD per output for that spec, lowest available channel; use `quote` for exact parameters; final charge follows the upstream channel actually billed):");
  for (const s of detail.specifications || []) {
    const ch = (s.channels || []).filter(c => c.availability === "available");
    const fixed = ch.filter(c => typeof c.amount_micros === "number");
    const min = fixed.length ? Math.min(...fixed.map(c => c.amount_micros)) / 1e6 : null;
    // Usage-priced channels carry no fixed amount; only `quote` can price them.
    const price = min !== null ? `$${min}` : ch.length ? "usage-priced, see quote" : "unavailable";
    out.push(`  ${s.operation.replace("generate_", "")} ${s.input_mode}  ${s.specification_label}  ${price}  (${ch.length} channel${ch.length === 1 ? "" : "s"})`);
  }
  process.stdout.write(out.join("\n") + "\n");
  return 0;
}

async function cmdQuote(name, values) {
  const kind = kindOf(name);
  if (!KINDS.includes(kind)) throw new UsageError("usage: quote <image|video|audio|3d> --model M --prompt P ...");
  const body = await buildRequest(`generate_${kind}`, values);
  print(summarizeQuote(await api("POST", `${endpoint(kind)}/quotes`, { body })));
  return 0;
}

// Until a Job reaches a terminal state, the exact request and its idempotency key live in
// <out>/.yir-pending/<command hash>.json. Re-running the same command then re-sends the same bytes under
// the same key (a lost response cannot create a second Job) or keeps waiting on the Job it already has.
// Once the Job is terminal the record is removed, so running the command again asks for a new generation.
function pendingPath(kind, values) {
  const refs = parseRefs(`generate_${kind}`, values).map(r => ({ role: r.role, src: /^https:\/\//i.test(r.src) || /^file_/.test(r.src) ? r.src : resolve(r.src), ...(r.subject ? { subject: r.subject } : {}) }));
  const id = JSON.stringify([kind, values.model, values.prompt, parseParams(values.param), refs, values.routing ?? null, values["max-cost"] ?? null, values.name ?? null,
    ...(values.duration !== undefined ? [values.duration] : []),
    ...(kind === "music" ? [values.lyrics ?? null, values["lyrics-file"] === undefined ? null : resolve(values["lyrics-file"])] : []),
    ...(kind === "3d" ? Object.keys(FLAGS_3D).map(k => values[k] ?? null) : []),
    ...(values.upscale ? ["upscale"] : [])]);
  return resolve(join(values.out || "yir-output", PENDING_DIR, `${createHash("sha256").update(id).digest("hex").slice(0, 32)}.json`));
}

// Windows refuses a rename or read while another process is replacing the same file; retry briefly.
async function whileBusy(fn) {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt >= 10 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e;
      await new Promise(r => setTimeout(r, 20 * attempt));
    }
  }
}

async function cmdGenerate(kind, values) {
  if (values.name !== undefined) stemOf(values, {});
  if (values["max-cost"] && !/^\d+(\.\d+)?$/.test(values["max-cost"])) throw new UsageError("--max-cost must be a decimal USD amount, e.g. 0.20");
  const path = pendingPath(kind, values);
  const readPending = async () => {
    try { return JSON.parse(await whileBusy(() => readFile(path, "utf8"))); } catch (e) {
      if (e.code === "ENOENT") return undefined;
      // A record that exists but cannot be read may hold a submitted Job's key: never replace it with a new paid submit.
      throw new UsageError(`cannot read pending record ${path}: ${e.message}; it may belong to a submitted Job, so check \`node yir.mjs job <id>\` before deleting it and retrying`);
    }
  };
  let pending = await readPending();
  // Every write goes to its own temporary file first, so an interrupted write never leaves a damaged record
  // and concurrent runs never touch each other's file. exclusive: keep a record another run already saved.
  const persistPending = async ({ exclusive = false } = {}) => {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}-${randomUUID()}.tmp`;
    const text = `${JSON.stringify(pending, null, 2)}\n`;
    try {
      await writeFile(tmp, text);
      if (!exclusive) return await whileBusy(() => rename(tmp, path)), true;
      try { await link(tmp, path); } catch (e) {
        if (e.code === "EEXIST") return false;
        // No hard links on this file system: publish atomically without the exclusive check,
        // so a record is never seen half-written (overlapping first runs may then submit twice).
        await whileBusy(() => rename(tmp, path));
      }
      return true;
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  };
  let jobId = pending?.job_id;
  if (jobId) {
    log(`resuming job ${jobId} from an earlier run of this command`);
  } else {
    if (pending?.body) {
      log("re-sending the unconfirmed submit from an earlier run of this command");
    } else {
      const body = await buildRequest(`generate_${kind}`, values);
      if (values["max-cost"]) body.max_cost = values["max-cost"];
      pending = { idempotency_key: randomUUID(), body, request: requestRecord(body, parseRefs(`generate_${kind}`, values)) };
      if (!(await persistPending({ exclusive: true }))) {
        // Another run of this command saved its submit first: send the same Idempotency-Key so both get one Job.
        pending = (await readPending()) ?? pending;
        log("another run of this command saved its submit first; using its Idempotency-Key");
      }
    }
    let job;
    try {
      job = await submit(`${endpoint(kind)}/generations`, pending.body, pending.idempotency_key);
    } catch (e) {
      // A definite rejection created no Job; forget it so a corrected command starts clean.
      if (e instanceof APIError && e.status < 500 && e.code !== "YIR_RATE_LIMITED") await rm(path, { force: true });
      throw e;
    }
    jobId = job.id;
    pending.job_id = jobId;
    await persistPending();
    log(`submitted job ${jobId} (${job.status}) model=${pending.body.model} params=${JSON.stringify(pending.body.parameters)}`);
    if (values["no-wait"]) return print(summarizeJob(job)), 0;
  }
  const timeout = Number(values.timeout || DEFAULT_TIMEOUT[kind]);
  const done = await waitForJob(jobId, timeout);
  if (!done) return timedOut(jobId, timeout);
  const code = await finish(done, values, pending.request);
  await rm(path, { force: true });
  return code;
}

function timedOut(id, timeout) {
  print({ id, status: "still_running", message: `Not terminal after ${timeout}s. The Job keeps running; re-run the same command, or: node yir.mjs job ${id} --wait --download` });
  return 3;
}

async function cmdJob(id, values) {
  if (!JOB_ID.test(String(id || "").trim())) throw new UsageError("usage: job <numeric id> [--wait] [--download]");
  id = id.trim();
  let job;
  if (values.wait) {
    const timeout = Number(values.timeout || 1800);
    job = await waitForJob(id, timeout);
    if (!job) return timedOut(id, timeout);
  } else {
    job = await api("GET", `/v1/jobs/${id}`);
  }
  if (values.download || values.wait) return finish(job, values);
  print(summarizeJob(job));
  return 0;
}

async function cmdCancel(id) {
  if (!JOB_ID.test(String(id || "").trim())) throw new UsageError("usage: cancel <numeric id>");
  print(summarizeJob(await api("POST", `/v1/jobs/${id.trim()}/cancel`)));
  return 0;
}

// Batch plan: {"defaults": {...}, "jobs": [{name, type, model, prompt, lyrics, lyrics_file, duration, params, image, refs, upscale, routing, max_cost}]}
// or a bare array of jobs. Each job's fields override defaults; params are merged.
// Local reference paths resolve against the plan file's folder.
async function loadPlan(file) {
  let raw;
  try { raw = JSON.parse(await readFile(file, "utf8")); } catch (e) { throw new UsageError(`cannot read plan ${file}: ${e.message}`); }
  const defaults = Array.isArray(raw) ? {} : raw.defaults || {};
  const list = Array.isArray(raw) ? raw : raw.jobs;
  if (!Array.isArray(list) || !list.length) throw new UsageError("plan needs a non-empty \"jobs\" array");
  const base = dirname(resolve(file));
  const local = src => (/^https:\/\//i.test(src) || /^file_[0-9a-f-]{36}$/.test(src) ? src : resolve(base, src));
  const seen = new Set();
  return list.map((j, i) => {
    const job = { ...defaults, ...j, params: { ...defaults.params, ...j.params } };
    const where = `jobs[${i}]${job.name ? ` (${job.name})` : ""}`;
    if (!NAME.test(job.name || "")) throw new UsageError(`${where}: "name" is required and may use letters, digits, '.', '_' and '-' only`);
    if (seen.has(job.name)) throw new UsageError(`${where}: duplicate name`);
    seen.add(job.name);
    if (!KINDS.includes(kindOf(job.type))) throw new UsageError(`${where}: "type" must be image, video, audio or 3d`);
    const values = {
      model: job.model, prompt: job.prompt, lyrics: job.lyrics, duration: job.duration,
      "lyrics-file": job.lyrics_file === undefined ? undefined : resolve(base, job.lyrics_file),
      image: [].concat(job.image || []).map(local),
      ref: [].concat(job.refs || []).map(r => { const k = String(r).indexOf("="); return k > 0 ? `${r.slice(0, k)}=${local(r.slice(k + 1))}` : r; }),
      routing: job.routing === undefined ? undefined : JSON.stringify(job.routing),
      upscale: job.upscale === true ? true : undefined,
    };
    if (job.max_cost !== undefined && !/^\d+(\.\d+)?$/.test(String(job.max_cost))) throw new UsageError(`${where}: max_cost must be a decimal USD amount`);
    return { name: job.name, kind: kindOf(job.type), values, params: job.params, maxCost: job.max_cost === undefined ? undefined : String(job.max_cost) };
  });
}

async function readState(path) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch (e) {
    if (e.code === "ENOENT") return { jobs: {} };
    throw new UsageError(`cannot read batch state ${path}: ${e.message}; restore it before retrying`);
  }
}

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

async function cmdBatch(file, values) {
  if (!file) throw new UsageError("usage: batch <plan.json> [--max-total USD] [--concurrency N] [--dry-run]");
  const maxTotal = values["max-total"] === undefined ? undefined : Number(values["max-total"]);
  if (maxTotal !== undefined && (!Number.isFinite(maxTotal) || !(maxTotal > 0))) throw new UsageError("--max-total must be a positive USD amount");
  const concurrency = Number(values.concurrency || 3);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) throw new UsageError("--concurrency must be 1-10");
  const jobs = await loadPlan(file);
  const outDir = values.out || "yir-output";
  const statePath = resolve(join(outDir, BATCH_STATE));
  const state = await readState(statePath);
  state.jobs ||= {};
  await mkdir(outDir, { recursive: true });
  // Writes are serialized so concurrent workers never interleave a partial state file.
  let saving = Promise.resolve();
  const persist = () => (saving = saving.then(async () => {
    await writeFile(`${statePath}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
    await rename(`${statePath}.tmp`, statePath);
  }));

  // Refresh delayed bills before discarding a failed run or admitting new spend.
  for (const s of Object.values(state.jobs)) {
    if (!s.job_id || !TERMINAL.has(s.status) || s.billing_status === "settled") continue;
    const current = await api("GET", `/v1/jobs/${s.job_id}`);
    s.billing_status = current.billing?.status ?? "unknown";
    s.charged_usd = current.billing?.total_charged_by_yir;
  }
  await persist();
  const todo = [];
  for (const j of jobs) {
    const s = state.jobs[j.name];
    if (s?.status === "succeeded" && s.files?.length && !s.error) { log(`${j.name}: done in an earlier run (job ${s.job_id})`); continue; }
    if (s?.status === "failed" || s?.status === "cancelled") {
      if (s.job_id && s.billing_status !== "settled") { log(`${j.name}: billing is not settled; retry after reconciliation`); continue; }
      if (!values["retry-failed"]) { log(`${j.name}: ${s.status} in an earlier run (job ${s.job_id}); pass --retry-failed to submit again`); continue; }
      state.prior_charged_usd = Number(state.prior_charged_usd || 0) + Number(s.charged_usd || 0);
      delete state.jobs[j.name];
    }
    todo.push(j);
  }

  // Quotes are free; they price the plan before anything is submitted. Jobs already submitted are only resumed.
  let quoted = 0;
  let unknownQuotes = 0;
  const problems = [];
  for (const j of todo) {
    const prior = state.jobs[j.name];
    if (prior?.job_id) continue;
    // An earlier submit whose outcome is unknown is re-sent byte for byte under its key, so it cannot become a second Job.
    if (prior?.idempotency_key && prior.body) {
      j.body = prior.body;
      j.quote = prior.quote == null ? null : Number(prior.quote);
      if (j.quote === null || !Number.isFinite(j.quote) || j.quote < 0) {
        j.quote = null;
        if (maxTotal === undefined || prior.body.max_cost !== undefined) {
          unknownQuotes++;
          continue;
        }
        problems.push(`${j.name}: saved unconfirmed submit has no valid quote; restore its state before retrying`);
        continue;
      }
      quoted += j.quote;
      log(`${j.name}: re-sending the unconfirmed submit from an earlier run`);
      continue;
    }
    try {
      j.body = await buildRequest(`generate_${j.kind}`, j.values, j.params);
      if (j.maxCost) j.body.max_cost = j.maxCost;
      const { max_cost, ...quoteBody } = j.body; // Quotes do not accept the generation-only spending cap.
      const q = await api("POST", `${endpoint(j.kind)}/quotes`, { body: quoteBody });
      // expected_amount includes reference-input charges an output-only primary estimate leaves out.
      const amount = q.expected_amount ?? q.primary?.amount;
      j.quote = amount == null ? null : Number(amount);
      j.vsOfficial = vsOfficial(q);
      if (!q.supply?.available) throw new Error(`no channel can run this request now (${(q.supply?.issues || []).map(i => i.code || i).join(", ") || "unavailable"})`);
      if (j.quote === null || !Number.isFinite(j.quote) || j.quote < 0) {
        j.quote = null;
        if (maxTotal !== undefined && j.body.max_cost === undefined) throw new UsageError("price is unknown; set this job's max_cost to allocate --max-total, or omit the batch budget for actual settlement");
        unknownQuotes++;
        log(`${j.name}: ${j.body.model} price pending; final charge follows actual settlement`);
      } else {
        quoted += j.quote;
        log(`${j.name}: ${j.body.model} quoted $${j.quote}`);
      }
    } catch (e) {
      problems.push(`${j.name}: ${e.code ? `${e.code} ` : ""}${e.message}`);
    }
  }
  // Every job is checked before anything is submitted, so one fix-up round covers the whole plan.
  if (problems.length) {
    throw new UsageError(`plan has ${problems.length} job(s) that cannot run as written:\n  ${problems.join("\n  ")}\nCheck parameters with \`model <id>\` or pick another model.`);
  }
  log(`plan: ${todo.length} job(s) to run, quoted total ${unknownQuotes ? "pending" : `$${quoted.toFixed(4)}`}${maxTotal ? ` (limit $${maxTotal})` : ""}`);
  if (values["dry-run"]) {
    // Savings are summed only over jobs whose official price is known; the count says how many that is.
    const compared = todo.filter(j => j.vsOfficial);
    const saved = compared.reduce((sum, j) => sum + Number(j.vsOfficial.saved_usd), 0);
    const official = compared.reduce((sum, j) => sum + Number(j.vsOfficial.official_usd), 0);
    return print({ dry_run: true, quoted_total_usd: unknownQuotes ? null : quoted.toFixed(4),
      vs_official: compared.length ? { jobs_compared: compared.length, jobs_total: todo.length, official_usd: official.toFixed(4), saved_usd: saved.toFixed(4) } : null,
      jobs: todo.map(j => ({ name: j.name, model: j.values.model, quoted_usd: j.quote, vs_official: j.vsOfficial ?? null, resume_job_id: state.jobs[j.name]?.job_id })) }), 0;
  }
  if (maxTotal !== undefined && quoted > maxTotal) throw new UsageError(`quoted total $${quoted.toFixed(4)} exceeds --max-total ${maxTotal}; drop jobs or raise the limit`);

  // Settle old/uncertain submits first: legacy jobs may have no server-side cap.
  const chargedTotal = () => Number(state.prior_charged_usd || 0) + Object.values(state.jobs).reduce((sum, s) => sum + Number(s.charged_usd || 0), 0);
  const outstanding = s => (s.job_id || s.idempotency_key) && (!TERMINAL.has(s.status) || (s.job_id && s.billing_status !== "settled"));
  let inFlight = 0;
  const run = async j => {
    const s = state.jobs[j.name] ||= {};
    let reserved = 0;
    try {
      if (!s.job_id) {
        const recovering = Boolean(s.idempotency_key && s.body);
        if (maxTotal !== undefined) {
          // Reserve synchronously, before the first await. Each new Job also gets a server cap.
          if (recovering && j.body.max_cost === undefined) {
            throw new UsageError("Cannot safely replay an unconfirmed submit without its original max_cost under --max-total; keep its state and resolve the original request before continuing");
          }
          const cap = Number(j.body.max_cost ?? j.quote);
          if (!Number.isFinite(cap) || cap < 0) throw new UsageError("invalid job budget");
          if (chargedTotal() + inFlight + cap > maxTotal + 1e-9) {
            log(`${j.name}: skipped, budget is spent or earlier jobs remain unresolved`);
            if (!recovering) s.status = "skipped_budget";
            return;
          }
          if (!recovering) j.body.max_cost = cap.toFixed(6);
          reserved = cap;
          inFlight += reserved;
        }
        s.idempotency_key ||= randomUUID();
        s.body = j.body;
        s.quote = j.quote;
        s.request ||= requestRecord(j.body, parseRefs(`generate_${j.kind}`, j.values));
        s.model = j.body.model;
        await persist();
        const job = await submit(`${endpoint(j.kind)}/generations`, j.body, s.idempotency_key);
        s.job_id = job.id;
        s.status = job.status;
        delete s.body;
        await persist();
        log(`${j.name}: submitted job ${job.id}`);
      } else {
        log(`${j.name}: resuming job ${s.job_id}`);
      }
      const timeout = Number(values.timeout || DEFAULT_TIMEOUT[j.kind]);
      const done = await waitForJob(s.job_id, timeout);
      if (!done) { s.status = "still_running"; log(`${j.name}: still running after ${timeout}s; re-run the batch to resume`); return; }
      s.status = done.status;
      s.final_provider = done.final_provider;
      s.charged_usd = done.billing?.total_charged_by_yir;
      s.billing_status = done.billing?.status ?? "unknown";
      if (s.billing_status === "settled") {
        inFlight -= reserved;
        reserved = 0;
      } else if (reserved > 0) {
        // Already charged money is counted by chargedTotal; reserve only the
        // uncharged remainder of the original cap, never the cap a second time.
        const remaining = Math.max(0, reserved - Number(s.charged_usd || 0));
        inFlight -= reserved - remaining;
        reserved = remaining;
      }
      if (done.status === "succeeded") {
        s.download_status = "pending";
        const paths = await save(done, outDir, j.name, s.request);
        if (!paths.length) throw new Error("Job succeeded but no result files are available to download");
        s.files = paths.map(p => basename(p));
        s.download_status = "succeeded";
        delete s.error;
      } else s.error = done.error;
      log(`${j.name}: ${done.status} via ${done.final_provider || "-"}, charged $${s.charged_usd ?? "0"}`);
    } catch (e) {
      if (!s.job_id) {
        s.status = "submit_error";
        if (e instanceof APIError && e.status < 500 && e.code !== "YIR_RATE_LIMITED") {
          delete s.idempotency_key;
          delete s.body;
          inFlight -= reserved;
          reserved = 0;
        }
      }
      if (s.status === "succeeded") s.download_status = "failed";
      s.error = e instanceof APIError ? { code: e.code, message: e.message, request_id: e.requestId } : { message: e.message };
      log(`${j.name}: ${e.code || ""} ${e.message}`);
    } finally {
      await persist();
    }
  };
  const recovering = todo.filter(j => state.jobs[j.name]?.job_id || state.jobs[j.name]?.idempotency_key);
  const fresh = todo.filter(j => !recovering.includes(j));
  await pool(recovering, concurrency, run);
  // Never admit fresh spending while an older request has an unknown final bill.
  const unresolved = Object.values(state.jobs).some(outstanding);
  if (maxTotal !== undefined && unresolved) {
    for (const j of fresh) state.jobs[j.name] = { status: "skipped_budget" };
    await persist();
  } else await pool(fresh, concurrency, run);
  await saving;

  const items = jobs.map(j => ({ name: j.name, ...state.jobs[j.name], request: undefined, idempotency_key: undefined, body: undefined, quote: undefined }));
  const total = chargedTotal();
  print({ out: resolve(outDir), charged_total_usd: total.toFixed(4), quoted_total_usd: unknownQuotes ? null : quoted.toFixed(4), jobs: items });
  return items.every(s => s.status === "succeeded" && s.files?.length && !s.error) ? 0 : items.some(s => s.status === "still_running") ? 3 : 1;
}

function hint(e) {
  if (e.code === "YIR_UNAUTHORIZED") return `Check YIR_API_KEY; create or copy an API Key in the Yir Console: ${CONSOLE_URL}`;
  if (e.code === "YIR_INSUFFICIENT_BALANCE" || e.action === "add_funds") return `Top up the wallet in the Yir Console: ${CONSOLE_URL}`;
  if (e.code === "YIR_SPEND_LIMIT_EXCEEDED") return `This API Key reached its monthly limit; raise it in the Yir Console: ${CONSOLE_URL}`;
  if (e.code === "YIR_ACCOUNT_RESTRICTED") return "Reserved and not currently returned; content safety rejections fail only that Job. Do not retry; show the user the message.";
  if (e.code === "YIR_BUDGET_EXCEEDED") return "The current price exceeds --max-cost (prices can change). Re-quote, show the user the new price, and raise --max-cost only if they accept it; otherwise choose a cheaper model/spec.";
  if (e.code === "YIR_MODEL_NOT_FOUND") return "Run `models` to list valid model IDs.";
  if (e.code === "YIR_INVALID_REQUEST") return "Run `model <id>` to check parameter names, values and reference roles.";
  if (e.code === "YIR_FIDELITY_EXCLUDED") return "No channel meets the requested routing fidelity; use {\"fidelity\":\"genuine\"} or another model.";
  if (e.code === "YIR_NO_EXECUTABLE_ROUTE" && e.retryAfterSec) return `Every channel for this request is temporarily down. Wait about ${Math.ceil(e.retryAfterSec / 60)} min (Retry-After ${e.retryAfterSec}s) before submitting again, or pick another model.`;
  if (e.code === "YIR_NO_EXECUTABLE_ROUTE") return "No channel can run this model/parameter combination now; try other parameters or another model.";
  if (e.action === "retry_later" || e.retryable) return "Retry later.";
  if (e.action === "contact_support") return `Contact Yir support via ${CONSOLE_URL} with the request_id.`;
  return undefined;
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: {
      help: { type: "boolean", short: "h" }, version: { type: "boolean" },
      model: { type: "string", short: "m" }, prompt: { type: "string" },
      lyrics: { type: "string" }, "lyrics-file": { type: "string" }, duration: { type: "string" },
      param: { type: "string", short: "p", multiple: true },
      image: { type: "string", multiple: true }, ref: { type: "string", multiple: true },
      routing: { type: "string" }, "max-cost": { type: "string" },
      out: { type: "string", short: "o" }, "no-wait": { type: "boolean" }, timeout: { type: "string" },
      wait: { type: "boolean" }, download: { type: "boolean" }, type: { type: "string" }, json: { type: "boolean" },
      name: { type: "string" }, "max-total": { type: "string" }, concurrency: { type: "string" },
      "dry-run": { type: "boolean" }, "retry-failed": { type: "boolean" },
      upscale: { type: "boolean" },
      texture: { type: "string" }, pbr: { type: "boolean" }, "face-limit": { type: "string" }, topology: { type: "string" },
    },
  });
  if (values.version) return process.stdout.write(`${VERSION}\n`), 0;
  const [cmd, arg] = positionals;
  if (values.help || !cmd || cmd === "help") return process.stdout.write(HELP), 0;
  if (ARITY[cmd] !== undefined && positionals.length > ARITY[cmd] + 1) {
    throw new UsageError(`unexpected argument "${positionals[ARITY[cmd] + 1]}" for ${cmd}; quote values that contain spaces (e.g. --prompt "a red fox"), run with --help`);
  }
  if (values.timeout !== undefined) {
    const timeout = Number(values.timeout);
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > MAX_TIMEOUT_SEC) throw new UsageError(`--timeout must be a positive number of seconds, at most ${MAX_TIMEOUT_SEC} (24 h)`);
  }
  if (ARITY[cmd] !== undefined) gatewayBase();
  switch (cmd) {
    case "models": return cmdModels(values);
    case "model": return cmdModel(arg, values);
    case "quote": return cmdQuote(arg, values);
    case "image": return cmdGenerate("image", values);
    case "video": return cmdGenerate("video", values);
    case "audio": case "music": return cmdGenerate("music", values);
    case "3d": return cmdGenerate("3d", values);
    case "job": return cmdJob(arg, values);
    case "cancel": return cmdCancel(arg);
    case "batch": return cmdBatch(arg, values);
    default: throw new UsageError(`unknown command "${cmd}"; run with --help`);
  }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code ?? 0; }, e => {
  if (e instanceof UsageError || e?.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" || e?.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" || e?.code === "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL") {
    log(`error: ${e.message}`);
    process.exitCode = 2;
  } else if (e instanceof APIError) {
    print({ error: { http_status: e.status, code: e.code, message: e.message, retryable: e.retryable, action: e.action, request_id: e.requestId }, hint: hint(e) });
    process.exitCode = 1;
  } else {
    log(`error: ${e?.message || e}`);
    process.exitCode = 1;
  }
});
