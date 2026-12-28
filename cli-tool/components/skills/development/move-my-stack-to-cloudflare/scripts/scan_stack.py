#!/usr/bin/env python3
"""Read-only inventory of a project's hosting, data and third-party services.

Prints what the project runs on today, so a migration plan to Cloudflare can be
built from evidence instead of guesses. It only reads files: no network, no
writes. It never opens real environment files (which hold secrets); it reads
only the committed templates listed in ENV_TEMPLATES, which hold no secrets by
convention, and uses their variable names.

Usage:
    python3 scan_stack.py [PROJECT_DIR] [--json]
"""
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

SKIP_DIRS = {
    ".git", "node_modules", ".next", ".nuxt", ".svelte-kit", ".astro", ".vercel",
    ".netlify", ".wrangler", "dist", "build", "out", ".output", "coverage",
    ".venv", "venv", "__pycache__", ".turbo", ".cache", "vendor", "target",
}
SOURCE_EXT = {".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx", ".py", ".vue", ".svelte", ".astro"}
MAX_FILES = 6000
MAX_BYTES = 1_000_000

# file or directory name -> (category, service)
FILE_SIGNALS = {
    "vercel.json": ("hosting", "Vercel"),
    "netlify.toml": ("hosting", "Netlify"),
    "fly.toml": ("hosting", "Fly.io"),
    "render.yaml": ("hosting", "Render"),
    "railway.json": ("hosting", "Railway"),
    "railway.toml": ("hosting", "Railway"),
    "Procfile": ("hosting", "Heroku (Procfile)"),
    "firebase.json": ("hosting", "Firebase"),
    "amplify.yml": ("hosting", "AWS Amplify"),
    "serverless.yml": ("compute", "AWS Lambda (Serverless Framework)"),
    "serverless.ts": ("compute", "AWS Lambda (Serverless Framework)"),
    "template.yaml": ("compute", "AWS SAM / CloudFormation"),
    "cdk.json": ("compute", "AWS CDK"),
    "app.yaml": ("hosting", "Google App Engine"),
    "Dockerfile": ("compute", "Container (Dockerfile)"),
    "docker-compose.yml": ("compute", "Docker Compose"),
    "docker-compose.yaml": ("compute", "Docker Compose"),
    "compose.yaml": ("compute", "Docker Compose"),
    "CNAME": ("hosting", "GitHub Pages (CNAME file)"),
    "wrangler.toml": ("cloudflare", "Cloudflare (wrangler.toml)"),
    "wrangler.json": ("cloudflare", "Cloudflare (wrangler.json)"),
    "wrangler.jsonc": ("cloudflare", "Cloudflare (wrangler.jsonc)"),
    "supabase/config.toml": ("database", "Supabase (local project)"),
    "prisma/schema.prisma": ("database", "Prisma schema"),
    "drizzle.config.ts": ("database", "Drizzle config"),
    "drizzle.config.js": ("database", "Drizzle config"),
    "terraform": ("infra", "Terraform"),
    "pulumi.yaml": ("infra", "Pulumi"),
    "Pulumi.yaml": ("infra", "Pulumi"),
}

# dependency name (exact or prefix ending in '/') -> (category, service)
DEP_SIGNALS = {
    # frameworks
    "next": ("framework", "Next.js"), "nuxt": ("framework", "Nuxt"), "astro": ("framework", "Astro"),
    "@sveltejs/kit": ("framework", "SvelteKit"), "@remix-run/": ("framework", "Remix"),
    "@react-router/": ("framework", "React Router (framework mode)"), "vite": ("framework", "Vite"),
    "gatsby": ("framework", "Gatsby"), "@angular/core": ("framework", "Angular"),
    "express": ("framework", "Express"), "fastify": ("framework", "Fastify"), "koa": ("framework", "Koa"),
    "hono": ("framework", "Hono"), "@nestjs/core": ("framework", "NestJS"), "@tanstack/react-start": ("framework", "TanStack Start"),
    "django": ("framework", "Django"), "flask": ("framework", "Flask"), "fastapi": ("framework", "FastAPI"),
    # hosting SDKs
    "@vercel/kv": ("kv", "Vercel KV"), "@vercel/blob": ("storage", "Vercel Blob"),
    "@vercel/edge-config": ("kv", "Vercel Edge Config"), "@vercel/postgres": ("database", "Vercel Postgres"),
    "@vercel/og": ("compute", "Vercel OG images"), "@vercel/analytics": ("analytics", "Vercel Analytics"),
    "@vercel/speed-insights": ("analytics", "Vercel Speed Insights"), "@netlify/functions": ("compute", "Netlify Functions"),
    "@netlify/blobs": ("storage", "Netlify Blobs"), "firebase": ("database", "Firebase client"),
    "firebase-admin": ("database", "Firebase Admin"), "firebase-functions": ("compute", "Cloud Functions for Firebase"),
    # databases
    "@supabase/supabase-js": ("database", "Supabase"), "@supabase/ssr": ("auth", "Supabase Auth (SSR)"),
    "@libsql/client": ("database", "Turso / libSQL"), "@tursodatabase/": ("database", "Turso"),
    "@neondatabase/serverless": ("database", "Neon Postgres"), "pg": ("database", "PostgreSQL (pg)"),
    "postgres": ("database", "PostgreSQL (postgres.js)"), "@prisma/client": ("database", "Prisma"),
    "drizzle-orm": ("database", "Drizzle ORM"), "kysely": ("database", "Kysely"), "mysql2": ("database", "MySQL"),
    "@planetscale/database": ("database", "PlanetScale"), "mongodb": ("database", "MongoDB"),
    "mongoose": ("database", "MongoDB (Mongoose)"), "better-sqlite3": ("database", "SQLite (better-sqlite3)"),
    "sqlite3": ("database", "SQLite"), "psycopg2": ("database", "PostgreSQL (psycopg2)"),
    "psycopg": ("database", "PostgreSQL (psycopg)"), "sqlalchemy": ("database", "SQLAlchemy"),
    "@aws-sdk/client-dynamodb": ("database", "DynamoDB"), "convex": ("database", "Convex"),
    # cache / kv
    "@upstash/redis": ("kv", "Upstash Redis"), "ioredis": ("kv", "Redis (ioredis)"), "redis": ("kv", "Redis"),
    "@upstash/ratelimit": ("kv", "Upstash Ratelimit"),
    # storage
    "@aws-sdk/client-s3": ("storage", "AWS S3"), "aws-sdk": ("storage", "AWS SDK v2"), "boto3": ("storage", "AWS (boto3)"),
    "@google-cloud/storage": ("storage", "Google Cloud Storage"), "@azure/storage-blob": ("storage", "Azure Blob Storage"),
    "cloudinary": ("media", "Cloudinary"), "uploadthing": ("storage", "UploadThing"), "imagekit": ("media", "ImageKit"),
    "sharp": ("media", "sharp (native image processing)"), "@mux/mux-node": ("media", "Mux video"),
    # queues / jobs / cron
    "@aws-sdk/client-sqs": ("queue", "AWS SQS"), "bullmq": ("queue", "BullMQ (Redis)"), "bull": ("queue", "Bull (Redis)"),
    "@upstash/qstash": ("queue", "Upstash QStash"), "inngest": ("queue", "Inngest"), "@trigger.dev/sdk": ("queue", "Trigger.dev"),
    "node-cron": ("cron", "node-cron"), "celery": ("queue", "Celery"),
    # realtime
    "pusher": ("realtime", "Pusher"), "pusher-js": ("realtime", "Pusher"), "ably": ("realtime", "Ably"),
    "socket.io": ("realtime", "Socket.IO server"), "ws": ("realtime", "ws (WebSocket server)"),
    "@liveblocks/client": ("realtime", "Liveblocks"), "partykit": ("realtime", "PartyKit"),
    # vector / ai
    "@pinecone-database/pinecone": ("vector", "Pinecone"), "@qdrant/js-client-rest": ("vector", "Qdrant"),
    "weaviate-client": ("vector", "Weaviate"), "chromadb": ("vector", "Chroma"), "openai": ("ai", "OpenAI API"),
    "@anthropic-ai/sdk": ("ai", "Anthropic API"), "ai": ("ai", "Vercel AI SDK"), "langchain": ("ai", "LangChain"),
    # email
    "resend": ("email", "Resend"), "@sendgrid/mail": ("email", "SendGrid"), "nodemailer": ("email", "Nodemailer (SMTP)"),
    "postmark": ("email", "Postmark"), "mailgun.js": ("email", "Mailgun"), "@aws-sdk/client-ses": ("email", "AWS SES"),
    # auth
    "@clerk/": ("auth", "Clerk"), "next-auth": ("auth", "Auth.js (NextAuth)"), "@auth/core": ("auth", "Auth.js"),
    "better-auth": ("auth", "Better Auth"), "lucia": ("auth", "Lucia"), "@auth0/": ("auth", "Auth0"),
    "@kinde-oss/": ("auth", "Kinde"), "@workos-inc/": ("auth", "WorkOS"),
    # search / bots / misc
    "algoliasearch": ("search", "Algolia"), "meilisearch": ("search", "Meilisearch"), "typesense": ("search", "Typesense"),
    "react-google-recaptcha": ("security", "Google reCAPTCHA"), "@hcaptcha/react-hcaptcha": ("security", "hCaptcha"),
    "@sentry/": ("observability", "Sentry"), "posthog-js": ("analytics", "PostHog"),
}

# env var name pattern -> (category, service). Names only.
ENV_SIGNALS = [
    (r"^SUPABASE_|^NEXT_PUBLIC_SUPABASE_", "database", "Supabase"),
    (r"^TURSO_|^LIBSQL_", "database", "Turso"),
    (r"^NEON_|^PG|^POSTGRES_", "database", "PostgreSQL"),
    (r"^DATABASE_URL$|^DIRECT_URL$", "database", "SQL database (DATABASE_URL)"),
    (r"^MONGO", "database", "MongoDB"),
    (r"^PLANETSCALE_", "database", "PlanetScale"),
    (r"^UPSTASH_|^KV_REST_API|^KV_URL", "kv", "Upstash / Vercel KV"),
    (r"^REDIS_", "kv", "Redis"),
    (r"^BLOB_READ_WRITE_TOKEN$", "storage", "Vercel Blob"),
    (r"^AWS_|^S3_", "storage", "AWS (S3 or other)"),
    (r"^CLOUDINARY_", "media", "Cloudinary"),
    (r"^PUSHER_", "realtime", "Pusher"),
    (r"^ABLY_", "realtime", "Ably"),
    (r"^PINECONE_", "vector", "Pinecone"),
    (r"^QDRANT_", "vector", "Qdrant"),
    (r"^RESEND_", "email", "Resend"),
    (r"^SENDGRID_", "email", "SendGrid"),
    (r"^POSTMARK_", "email", "Postmark"),
    (r"^SMTP_", "email", "SMTP"),
    (r"^CLERK_|^NEXT_PUBLIC_CLERK_", "auth", "Clerk"),
    (r"^AUTH0_", "auth", "Auth0"),
    (r"^NEXTAUTH_|^AUTH_SECRET$", "auth", "Auth.js"),
    (r"^ALGOLIA_", "search", "Algolia"),
    (r"^RECAPTCHA_", "security", "Google reCAPTCHA"),
    (r"^QSTASH_", "queue", "Upstash QStash"),
    (r"^INNGEST_", "queue", "Inngest"),
    (r"^VERCEL_", "hosting", "Vercel"),
    (r"^NETLIFY_", "hosting", "Netlify"),
    (r"^FIREBASE_", "database", "Firebase"),
    (r"^CLOUDFLARE_|^CF_", "cloudflare", "Cloudflare (already in use)"),
]

# source code pattern -> (flag, why it matters on Workers)
CODE_FLAGS = [
    (r"""(?:require\(|from\s+)['"](?:node:)?child_process['"]""", "child_process",
     "Workers cannot spawn processes: needs a Container or a rewrite"),
    (r"""(?:require\(|from\s+)['"](?:node:)?fs(?:/promises)?['"]""", "fs",
     "Workers have no persistent local disk: move file reads to static assets, R2 or KV"),
    (r"""\.listen\(\s*(?:process\.env\.PORT|\d{2,5}|port)""", "long-running server",
     "A server that calls listen() must become a fetch handler (Hono/itty) or run in a Container"),
    (r"""new\s+WebSocketServer|(?:require\(|from\s+)['"](?:socket\.io|ws)['"]""", "websocket server",
     "WebSocket servers move to Durable Objects (hibernation API)"),
    (r"""setInterval\(""", "setInterval",
     "Timers do not outlive a request: move periodic work to Cron Triggers or Durable Object alarms"),
    (r"""export\s+const\s+runtime\s*=\s*['"]nodejs['"]""", "Next.js nodejs runtime",
     "Check the route against the Next.js-on-Workers compatibility notes"),
    (r"""revalidate\s*[:=]|unstable_cache|revalidateTag|revalidatePath""", "Next.js ISR/cache",
     "ISR needs the adapter's cache configuration (R2/KV incremental cache)"),
]
NEXT_ONLY_FLAGS = {"Next.js nodejs runtime", "Next.js ISR/cache"}
SERVER_ONLY_FLAGS = {"setInterval"}
NON_RUNTIME = re.compile(r"(^|/)(tests?|__tests__|e2e|scripts|fixtures|mocks?)/|\.(test|spec|config|stories)\.[a-z]+$|^[^/]*\.config\.")
SERVER_PATH = re.compile(r"(^|/)(api|server|functions|routes|workers?|jobs|cron)/|(^|/)(server|index|main|app)\.(js|mjs|cjs|ts|py)$")
ENV_TEMPLATES = {"env.example", "env.sample", "env.template", "env.dist", "env.defaults",
                 "env.local.example", "env.development.example", "env.production.example", "dev.vars.example"}
NATIVE_DEPS = {"sharp", "bcrypt", "canvas", "better-sqlite3", "sqlite3", "argon2", "node-gyp", "puppeteer", "playwright", "@prisma/client"}


TRUNCATED = {"value": False}


def walk(root: Path):
    count = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in filenames:
            count += 1
            if count > MAX_FILES:
                TRUNCATED["value"] = True
                return
            path = Path(dirpath) / name
            if path.is_file() and not path.is_symlink():
                yield path


def clean(value, limit: int = 160) -> str:
    """Repository text is data: strip control characters and cap the length before printing."""
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", str(value)).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def env_keys(text: str):
    """Yield (name, line) for each assignment, skipping continuation lines of quoted multiline values."""
    open_quote = None
    for line in text.splitlines():
        if open_quote:
            if open_quote in line:
                open_quote = None
            continue
        m = re.match(r"\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=(?!=)(.*)$", line)
        if not m:
            continue
        value = m.group(2).strip()
        if value[:1] in ("'", '"') and value.count(value[0]) == 1:
            open_quote = value[0]
        yield m.group(1), line


def read_text(path: Path) -> str:
    try:
        if not path.is_file() or path.stat().st_size > MAX_BYTES:
            return ""
        return path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""


def match_dep(name: str):
    if name in DEP_SIGNALS:
        return DEP_SIGNALS[name]
    for key, value in DEP_SIGNALS.items():
        if key.endswith("/") and name.startswith(key):
            return value
    return None


def parse_requirements(text: str):
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or line.startswith("-"):
            continue
        yield re.split(r"[<>=!~\[ ;]", line, maxsplit=1)[0].lower()


def scan(root: Path) -> dict:
    found: dict[str, dict] = {}
    flags: dict[str, dict] = {}
    env_names: set[str] = set()
    native: set[str] = set()
    crons: list[str] = []
    files_scanned = 0

    def add(category, service, evidence):
        evidence = clean(evidence)
        key = f"{category}:{service}"
        entry = found.setdefault(key, {"category": category, "service": service, "evidence": []})
        if evidence not in entry["evidence"] and len(entry["evidence"]) < 6:
            entry["evidence"].append(evidence)

    for rel, (cat, svc) in FILE_SIGNALS.items():
        if "/" in rel and (root / rel).exists():
            add(cat, svc, rel)
        elif rel == "terraform" and (root / rel).is_dir():
            add(cat, svc, rel)
    if (root / "supabase" / "functions").is_dir():
        add("compute", "Supabase Edge Functions", "supabase/functions/")
    if (root / "supabase" / "migrations").is_dir():
        add("database", "Supabase (migrations)", "supabase/migrations/")
    if (root / "netlify" / "functions").is_dir():
        add("compute", "Netlify Functions", "netlify/functions/")

    for path in walk(root):
        rel = path.relative_to(root).as_posix()
        name = path.name
        signal = FILE_SIGNALS.get(name)
        if signal and name != "terraform":
            add(signal[0], signal[1], rel)
        if name == "app.json" and re.search(r'"(buildpacks|formation|addons)"', read_text(path)):
            add("hosting", "Heroku (app.json)", rel)
        if name == "vercel.json":
            try:
                data = as_dict(json.loads(read_text(path) or "{}"))
            except json.JSONDecodeError:
                data = {}
            jobs = data.get("crons")
            for c in jobs if isinstance(jobs, list) else []:
                c = as_dict(c)
                crons.append(clean(f"{rel}: {c.get('schedule')} {c.get('path')}"))
        if name == "package.json":
            try:
                pkg = as_dict(json.loads(read_text(path) or "{}"))
            except json.JSONDecodeError:
                continue
            deps = {**as_dict(pkg.get("dependencies")), **as_dict(pkg.get("devDependencies"))}
            for dep in deps:
                hit = match_dep(dep)
                if hit:
                    add(hit[0], hit[1], f"{rel}: {dep}")
                if dep in NATIVE_DEPS:
                    native.add(dep)
                if dep == "gh-pages":
                    add("hosting", "GitHub Pages (gh-pages)", f"{rel}: gh-pages")
            scripts = " ".join(str(v) for v in as_dict(pkg.get("scripts")).values())
            for cli, svc in (("vercel", "Vercel"), ("netlify", "Netlify"), ("firebase deploy", "Firebase"),
                             ("fly deploy", "Fly.io"), ("wrangler", "Cloudflare (wrangler scripts)")):
                if cli in scripts:
                    add("cloudflare" if svc.startswith("Cloudflare") else "hosting", svc, f"{rel}: scripts")
        elif name in ("requirements.txt", "pyproject.toml", "Pipfile"):
            text = read_text(path).lower()
            if name == "requirements.txt":
                pkgs = set(parse_requirements(text))
            else:
                pkgs = set(re.findall(r'^\s*"?([a-z0-9_.-]+)"?\s*=', text, re.M))
                pkgs |= set(re.findall(r'"([a-z0-9_.-]+)\s*(?:\[[^\]"]*\])?\s*(?:[<>=!~;][^"]*)?"', text))
            for dep in pkgs:
                hit = match_dep(dep)
                if hit:
                    add(hit[0], hit[1], f"{rel}: {dep}")
        elif name in ("Gemfile",):
            add("framework", "Ruby app (Gemfile)", rel)
        elif name == "composer.json":
            add("framework", "PHP app (composer.json)", rel)
        elif name == "go.mod":
            add("framework", "Go app (go.mod)", rel)
        elif name.lstrip(".") in ENV_TEMPLATES:
            text = read_text(path)
            example = True
            for key, line in env_keys(text):
                env_names.add(key)
                for pattern, cat, svc in ENV_SIGNALS:
                    if re.search(pattern, key):
                        add(cat, svc, f"{rel}: {key}")
                if example and key in ("DATABASE_URL", "DIRECT_URL"):
                    value = line.split("=", 1)[1]
                    for host, svc in (("supabase", "Supabase Postgres"), ("neon.tech", "Neon Postgres"),
                                      ("rds.amazonaws", "AWS RDS"), ("planetscale", "PlanetScale"),
                                      ("turso.io", "Turso"), ("railway", "Railway Postgres"), ("render.com", "Render Postgres")):
                        if host in value:
                            add("database", svc, f"{rel}: {key} host")
        elif rel.startswith(".github/workflows/") and name.endswith((".yml", ".yaml")):
            text = read_text(path).lower()
            for needle, svc in (("vercel", "Vercel"), ("netlify", "Netlify"), ("aws-actions", "AWS"),
                                ("google-github-actions", "Google Cloud"), ("flyctl", "Fly.io"),
                                ("peaceiris/actions-gh-pages", "GitHub Pages"), ("actions/deploy-pages", "GitHub Pages"),
                                ("firebase", "Firebase"), ("wrangler", "Cloudflare (CI)"), ("heroku", "Heroku")):
                if needle in text:
                    add("cloudflare" if svc.startswith("Cloudflare") else "hosting", svc, rel)
        elif rel == "prisma/schema.prisma" or name == "schema.prisma":
            m = re.search(r'provider\s*=\s*"(postgresql|mysql|sqlite|mongodb|sqlserver|cockroachdb)"', read_text(path))
            if m:
                add("database", f"Prisma provider: {m.group(1)}", rel)

        if path.suffix in SOURCE_EXT and not NON_RUNTIME.search(rel):
            files_scanned += 1
            text = read_text(path)
            if not text:
                continue
            for pattern, flag, why in CODE_FLAGS:
                if flag in SERVER_ONLY_FLAGS and not SERVER_PATH.search(rel):
                    continue
                hits = len(re.findall(pattern, text))
                if hits:
                    entry = flags.setdefault(flag, {"flag": flag, "why": why, "files": []})
                    if len(entry["files"]) < 8:
                        entry["files"].append(rel)

    if not any(e["service"] == "Next.js" for e in found.values()):
        for flag in NEXT_ONLY_FLAGS:
            flags.pop(flag, None)

    by_category: dict[str, list] = {}
    for entry in found.values():
        by_category.setdefault(entry["category"], []).append(entry)
    for items in by_category.values():
        items.sort(key=lambda e: e["service"])

    return {
        "project": str(root),
        "services": by_category,
        "workers_compatibility_flags": sorted(flags.values(), key=lambda f: f["flag"]),
        "native_dependencies": sorted(native),
        "scheduled_jobs": crons,
        "env_var_names": sorted(env_names),
        "source_files_scanned": files_scanned,
        "truncated_at_file_limit": TRUNCATED["value"],
    }


ORDER = ["hosting", "framework", "compute", "database", "kv", "storage", "media", "queue", "cron",
         "realtime", "vector", "ai", "auth", "email", "search", "security", "analytics", "observability",
         "infra", "cloudflare"]


def render(result: dict) -> str:
    out = [f"# Stack inventory: {result['project']}", ""]
    services = result["services"]
    if not services:
        out.append("No known services detected. Read the README and deploy config by hand.")
    for cat in ORDER + sorted(set(services) - set(ORDER)):
        if cat not in services:
            continue
        out.append(f"## {cat}")
        for e in services[cat]:
            out.append(f"- **{e['service']}** — {', '.join(e['evidence'])}")
        out.append("")
    if result["scheduled_jobs"]:
        out.append("## scheduled jobs")
        out += [f"- {c}" for c in result["scheduled_jobs"]] + [""]
    if result["workers_compatibility_flags"]:
        out.append("## Workers compatibility flags")
        out.append("_Leads to read, not verdicts: code that runs only at build time, in tests or in the browser is fine._")
        for f in result["workers_compatibility_flags"]:
            out.append(f"- **{f['flag']}**: {f['why']} ({', '.join(f['files'])})")
        out.append("")
    if result["native_dependencies"]:
        out.append("## native dependencies (check Workers support)")
        out.append("- " + ", ".join(result["native_dependencies"]))
        out.append("")
    if "cloudflare" in services:
        out.append("Parts of this project already run on Cloudflare: plan only what is still elsewhere.")
        out.append("")
    if result.get("truncated_at_file_limit"):
        out.append(f"Scan stopped at {MAX_FILES} files: some services may be missing. Re-run on each app folder.")
        out.append("")
    out.append(f"_{result['source_files_scanned']} runtime source files scanned (tests, scripts and configs skipped); env values were not read._")
    return "\n".join(out)


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    root = Path(args[0] if args else ".").resolve()
    if not root.is_dir():
        print(f"Not a directory: {root}", file=sys.stderr)
        return 2
    result = scan(root)
    print(json.dumps(result, indent=2) if "--json" in argv else render(result))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
