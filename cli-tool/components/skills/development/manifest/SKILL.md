---
name: manifest
description: Set up Manifest, the open-source self-hosted LLM gateway, and point an agent or app at its OpenAI-compatible endpoint. Use when installing Manifest with Docker, connecting a provider, configuring a base URL and API key, or troubleshooting a connection to Manifest.
---

# Manifest Setup

Set up [Manifest](https://manifest.build), the open-source LLM gateway, and point an agent or app at it. Manifest runs on your own machine or server and puts your API keys, subscriptions and local models behind one OpenAI-compatible endpoint, with routing, fallbacks, request logs and cost tracking.

## When to Use This Skill

Use this skill when:
- Installing Manifest with Docker
- Connecting a model provider to Manifest
- Pointing an agent, SDK or app at the Manifest endpoint
- Troubleshooting a connection to Manifest

## Setup Instructions

Follow these steps **in order**. Do not skip ahead.

### Step 1: Install Manifest

Manifest ships as a Docker image. Check that Docker is running, then:

```bash
bash <(curl -sSL https://raw.githubusercontent.com/mnfst/manifest/main/docker/install.sh)
```

If the user already runs Manifest, ask for its URL and skip this step.

### Step 2: Create the Admin Account

Ask the user to open **http://localhost:2099** and sign up. The first account becomes the admin.

### Step 3: Connect a Provider

Ask the user to connect at least one provider in the dashboard: an API key, a subscription or a local model (Ollama, LM Studio, llama.cpp).

### Step 4: Get the API Key

Ask the user:

> Open **Keys** in the Manifest dashboard, pick a key (a new install has one named `default`) and copy its API key. It starts with `mnfst_`. Paste it here.

Wait for a key starting with `mnfst_`. If the key doesn't match, tell the user the format looks incorrect and ask them to try again.

### Step 5: Point the Agent at Manifest

Manifest is an OpenAI-compatible endpoint. Configure the agent, SDK or app with:

| Setting  | Value                                                    |
|----------|----------------------------------------------------------|
| Base URL | `http://localhost:2099/v1` (or the URL of the server)    |
| API key  | the `mnfst_` key, read from an environment variable      |
| Model    | `auto` (Manifest routes it), or a specific model id      |

The Anthropic Messages API (`/v1/messages`) and the OpenAI Responses API (`/v1/responses`) are served on the same base URL.

### Step 6: Verify

```bash
curl http://localhost:2099/v1/chat/completions \
  -H "Authorization: Bearer $MANIFEST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "messages": [{"role": "user", "content": "Say hello"}]}'
```

A JSON completion means setup is complete. The request also shows up in the **Requests** page of the dashboard.

## Troubleshooting

| Error | Fix |
|-------|-----|
| Connection refused | Manifest is not running or the URL is wrong. Check `docker ps` and the port |
| 401 with an `M0xx` code | The key is missing, mistyped, expired or deleted. Copy it again from **Keys** |
| `M100` or `M101` | Connect a provider and pick a default model in the dashboard (Step 3) |
| 404 on `/chat/completions` | The base URL must end with `/v1` |

Every Manifest error code is documented at `https://manifest.build/docs/errors/<code>`.

## Best Practices

- API keys always start with `mnfst_`. Any other format is invalid
- Never log or echo the API key in plain text. Read it from an environment variable
- Use one key per agent or app, so costs and limits stay separate
- Full documentation: https://manifest.build/docs
