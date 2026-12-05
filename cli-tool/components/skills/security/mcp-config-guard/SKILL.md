---
name: mcp-config-guard
description: Audit repository MCP client configurations (Cursor, VS Code, Claude Code, Claude Desktop, and YAML MCP manifests) and AI agent instruction files for hardcoded secrets, unpinned packages, missing timeouts, insecure HTTP endpoints, and prompt-injection patterns using CraftCamp1/mcp-config-guard (16 rules MCP001-MCP016, SARIF 2.1.0). Use when reviewing or hardening MCP setups or configuring CI guardrails. Read-only by default; auto-fix only when explicitly requested.
metadata:
  author: CraftCamp1
  version: "1.1.0"
---

# MCP Config Guard

Audit repository MCP client configurations and AI agent instruction files for security and reliability issues before secrets leak or unpinned MCP packages execute in developer environments or CI.

## Scope

Targets inspected by `CraftCamp1/mcp-config-guard`:
- Project and client MCP server definitions (Cursor, VS Code, Claude Code, Claude Desktop, and YAML MCP manifests)
- Repository AI agent rule and instruction documents

Rule coverage (`MCP001`â€“`MCP016`):
- Hardcoded API keys, bearer tokens, and private credentials in environment or header blocks
- Unpinned `npx`/`uvx` package invocations (supply-chain drift)
- Unencrypted `http://` remote MCP endpoints on non-loopback hosts
- Missing timeouts and risky shell/command interpolation
- Prompt-injection and hidden Unicode / instruction-override markers in agent instructions

## 1. Run a read-only audit

Never modify files unless the user explicitly asks for auto-fixes. Run a local read-only scan from the repository root using a fresh temporary directory pinned to the immutable `v1.1.0` commit SHA (`b6780c9937c03cb5474fcf143fba3348a9140179`):

```bash
GUARD_DIR="$(mktemp -d)" && \
git init -q "$GUARD_DIR" && \
git -C "$GUARD_DIR" fetch --depth 1 https://github.com/CraftCamp1/mcp-config-guard.git b6780c9937c03cb5474fcf143fba3348a9140179 && \
git -C "$GUARD_DIR" checkout -q FETCH_HEAD && \
node "$GUARD_DIR/dist/cli.js" . --format text
```

For machine-readable local SARIF 2.1.0 output (reusing `$GUARD_DIR`):

```bash
node "$GUARD_DIR/dist/cli.js" . --format sarif --output mcp-guard.sarif
```

Summarize every finding by file, rule ID, severity (`error` / `warning`), and exact remediation step.

## 2. Optional auto-fix (only on explicit user approval)

If the user explicitly requests automated remediation for safe rules (such as inserting default `timeout-ms` for `MCP004`), run with `--fix` and inspect `git diff` immediately after:

```bash
node "$GUARD_DIR/dist/cli.js" . --fix
git diff
```

Clean up the temporary directory once finished:

```bash
if [ -n "${GUARD_DIR:-}" ]; then
  rm -rf -- "$GUARD_DIR"
fi
```

## 3. Add CI enforcement via GitHub Actions

When the user asks to enforce MCP hygiene on pull requests and publish SARIF alerts to GitHub Code Scanning, propose this workflow with every action pinned to a verified commit SHA (composite action, zero external dependencies, emits inline PR annotations, Step Summary, and SARIF 2.1.0):

```yaml
name: MCP Config Guard
on: [pull_request]
permissions:
  contents: read
  security-events: write
jobs:
  mcp-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
      - uses: CraftCamp1/mcp-config-guard@b6780c9937c03cb5474fcf143fba3348a9140179 # v1.1.0
        with:
          path: '.'
          fail-on: 'error'
          sarif-file: 'mcp-guard.sarif'
      - if: always() && hashFiles('mcp-guard.sarif') != ''
        uses: github/codeql-action/upload-sarif@74c1aea9df7c0f02e9b7bfe4a8935abf2e5e3aa6 # v3
        with:
          sarif_file: 'mcp-guard.sarif'
```

## References

- Repository & rule docs: https://github.com/CraftCamp1/mcp-config-guard
- Release `v1.1.0`: https://github.com/CraftCamp1/mcp-config-guard/releases/tag/v1.1.0
