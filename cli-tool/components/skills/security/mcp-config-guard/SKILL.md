---
name: mcp-config-guard
description: Audit MCP configuration files (.cursor/mcp.json, .vscode/mcp.json, .mcp.json, claude_desktop_config.json, mcp.yaml) and AI agent instruction files (AGENTS.md, .cursorrules) for hardcoded secrets, unpinned packages, missing timeouts, insecure HTTP endpoints, and prompt-injection patterns using CraftCamp1/mcp-config-guard (16 rules MCP001-MCP016, SARIF 2.1.0). Use when reviewing or hardening MCP configs or setting up CI guardrails. Read-only by default; auto-fix only when explicitly requested.
metadata:
  author: CraftCamp1
  version: "1.1.0"
---

# MCP Config Guard

Audit repository MCP configuration files and AI agent instruction files for security and reliability issues before secrets leak or unpinned MCP packages execute in developer environments or CI.

## Scope

Files inspected:
- MCP client configs: `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `claude_desktop_config.json`, `mcp.yaml`
- Agent instruction files: `AGENTS.md`, `CLAUDE.md`, `.cursorrules`

Rule coverage (`MCP001`–`MCP016`):
- Hardcoded API keys, bearer tokens, and private credentials in `env` or `headers`
- Unpinned `npx`/`uvx` package invocations (supply-chain drift)
- Unencrypted `http://` remote MCP endpoints on non-loopback hosts
- Missing timeouts and risky shell/command interpolation
- Prompt-injection and hidden Unicode / instruction-override markers in agent rules

## 1. Run a read-only audit

Never modify config files unless the user explicitly asks for auto-fixes. Run a local read-only scan from the repository root using the pinned GitHub repository (`CraftCamp1/mcp-config-guard@v1.1.0`):

```bash
git clone --depth 1 --branch v1.1.0 https://github.com/CraftCamp1/mcp-config-guard.git /tmp/mcp-config-guard
node /tmp/mcp-config-guard/dist/cli.js scan . --format text
```

For machine-readable output or GitHub Code Scanning:

```bash
node /tmp/mcp-config-guard/dist/cli.js scan . --format sarif --sarif-file mcp-guard.sarif
```

Summarize every finding by file, rule ID, severity (`error` / `warning`), and exact remediation step.

## 2. Optional auto-fix (only on explicit user approval)

If the user explicitly requests automated remediation for safe rules (such as inserting default `timeout-ms` for `MCP004`), run with `--fix` and show `git diff` immediately after:

```bash
node /tmp/mcp-config-guard/dist/cli.js scan . --fix
git diff
```

## 3. Add CI enforcement via GitHub Actions

When the user asks to enforce MCP config hygiene on pull requests, propose this workflow using `CraftCamp1/mcp-config-guard@v1` (composite action, zero external dependencies, emits inline PR annotations, Step Summary, and optional SARIF 2.1.0):

```yaml
name: MCP Config Guard
on: [pull_request]
jobs:
  mcp-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: CraftCamp1/mcp-config-guard@v1
        with:
          path: '.'
          fail-on: 'error'
          sarif-file: 'mcp-guard.sarif'
```

## References

- Repository & rule docs: https://github.com/CraftCamp1/mcp-config-guard
- Release `v1.1.0`: https://github.com/CraftCamp1/mcp-config-guard/releases/tag/v1.1.0
