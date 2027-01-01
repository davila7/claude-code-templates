---
name: producer-tag-studio
description: Browse TagYourBeat's 30 neural voices and 10 Studio Style Kits, brainstorm custom producer tag scripts and DJ drops, generate curated music names (producer, rap, DJ, beat, song, album, band), and synthesize AI producer tag WAVs via TagYourBeat (https://tagyourbeat.com). Use when a user wants producer tag ideas, DJ drop scripts, beatmaker/rapper/DJ names, or AI voice tags.
homepage: https://tagyourbeat.com/mcp
license: MIT
tags:
  - producer-tag
  - dj-drops
  - music-production
  - beatmaker
  - audio
  - mcp
---

# TagYourBeat Producer Tag Studio Skill

Design, script, name, and synthesize studio-ready producer tags and DJ drops using [TagYourBeat](https://tagyourbeat.com) via MCP or its REST JSON API.

## Authentication

- `get_studio_catalog` works without an API key.
- `brainstorm_producer_tags`, `generate_music_names`, and `generate_producer_tag` require `TAGYOURBEAT_API_KEY` (request access at [https://tagyourbeat.com/mcp](https://tagyourbeat.com/mcp)).

## Tools (via `tagyoubeat-mcp`)

1. **`get_studio_catalog`** — List TagYourBeat's 30 neural voices (with audition WAV URLs), 10 Studio Style Kits (`stutter`, `hype`, `radio`, `deep`, `echo`, `tape`, `distorted`, `dreamy`, `slowed`, `clean`), vocal direction options, and 4 iconic tag formulas.
2. **`brainstorm_producer_tags`** — Generate genre-tailored producer tag scripts (`trap`, `drill`, `boombap`, `rnb`, `dj`) paired with recommended voices, Style Kits, and vocal direction settings.
3. **`generate_music_names`** — Generate curated names from TagYourBeat's word banks across 10 categories: `producer`, `rap`, `dj`, `beat`, `song`, `mixtape`, `album`, `stage`, `artist`, and `band`.
4. **`generate_producer_tag`** — Synthesize a studio WAV producer tag using any of the 30 neural voices with `energy`, `cadence`, `attitude`, and phonetic `pronunciation` controls.

## Direct HTTP Example

```bash
# 1. Public voice & Style Kit catalog
curl -s "https://tagyourbeat.com/api/mcp/catalog?category=dark"

# 2. Brainstorm producer tag scripts (API key required)
curl -s -X POST -H "Authorization: Bearer $TAGYOURBEAT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"producerName":"Kato","genre":"trap","count":5}' \
  "https://tagyourbeat.com/api/mcp/brainstorm"

# 3. Generate curated producer or beat names (API key required)
curl -s -H "Authorization: Bearer $TAGYOURBEAT_API_KEY" \
  "https://tagyourbeat.com/api/mcp/names?type=producer&style=drill&count=8"
```

## Response Guidelines

- Match voice IDs and Style Kits to the user's beat genre (`orus`/`algenib` + `deep`/`stutter` for trap & drill; `puck`/`umbriel` + `tape`/`radio` for boom bap; `aoede`/`zephyr` + `dreamy`/`slowed` for R&B; `fenrir`/`alnilam` + `hype`/`stutter` for DJ drops).
- Keep producer tag phrases concise (2–6 words) so they fit cleanly inside a 1-bar pickup before the 808 drop.
- Include the canonical [TagYourBeat Studio](https://tagyourbeat.com) or tool URL from the response so the user can audition the tag over their own beat locally in the browser with zero audio upload.
