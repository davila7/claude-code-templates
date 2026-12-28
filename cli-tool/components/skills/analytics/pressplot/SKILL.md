---
name: pressplot
description: Create publication-grade SVG charts and bespoke infographics (17 chart types × 9 art-directed design systems) using the zero-dependency PressPlot CLI, MCP server, Claude Code plugin, or Pi extension. Use when asked to visualize data, turn CSV/JSON into README/report charts, or critique chart quality.
---

# PressPlot — Publication-Grade Chart & Bespoke Infographic Skill

PressPlot renders deterministic, zero-dependency SVG and interactive HTML visuals across **17 chart types (8 core + 9 bespoke infographics)** and **9 art-directed design systems** (6 light editorial/print + 3 dark engineering/scientific) plus `auto` adaptive mode.

For copy-paste minimal valid JSON recipes for **all 17 chart types** and bilingual/scale/annotation pitfalls, load [`references/chart-recipes.md`](references/chart-recipes.md). For **multi-chart publication HTML reports** (`ReportSpec`), load [`references/report-cookbook.md`](references/report-cookbook.md).

## 1. Quick Install

- **Claude Code Plugin (Skill + MCP):**
  ```text
  /plugin marketplace add tony-sha/pressplot
  /plugin install pressplot@pressplot
  ```
- **Universal Agent Skill (Claude Code / Cursor / Codex):**
  ```bash
  npx skills@1.12.1 add tony-sha/pressplot
  ```
- **CLI (zero install):** `npx pressplot@0.2.0 render spec.json -o chart.svg --theme editorial --strict`
- **Pi Coding Agent:** `pi install npm:pressplot@0.2.0`

## 2. Chart Selection Decision Tree (17 Types)

Start with the analytical question:

1. **Comparing categories or parts of a whole**
   - Simple magnitudes or grouped/stacked bars → `bar` (`orientation: "horizontal"` for >6 items or long labels; put value axis label on `yAxis.label`)
   - 2D area-proportional category share × composition → `marimekko` (use `otherThreshold: 0.05` for skewed power-law tails; narrow columns auto-stagger below the bars)
   - Hierarchical tree shares (depth 1–4) → `sunburst` (`pathField` or `levels`)
   - Multi-set intersections (replaces Venn diagrams) → `upset` (`sets: [...]` or combo `x`+`y`)
2. **Tracking change over time or periods**
   - Continuous trend (optional confidence band via `yLow`/`yHigh`) → `line` (`directLabels: true` avoids legend bounce)
   - Cumulative total / share stack / range band (`yStart`) → `area`
   - **Exactly 2 periods** before vs after → `slope`
   - Rank movement across ≥2 periods → `bump` (`rankOrder: "asc"` for latency/lower-is-better, or `valuesAreRanks: true`)
   - **>5 series** that would turn into spaghetti → `sparkgrid` (small multiples)
3. **Comparing gaps, bridges, or distributions**
   - Before-vs-after or target-vs-actual gap per item → `dumbbell` (`yStart`, `y`, `dumbbellSortBy`)
   - Bridge decomposition (`start` → `delta` → `subtotal` → `total`) → `waterfall`
   - Continuous distributions across 2–16 groups → `ridgeline` (raw `x` or pre-binned `x`+`y`)
4. **Correlation, structure, and flow**
   - Two numeric/time variables (+ optional `sqrt` bubble `size`, OLS `showTrendline`) → `scatter`
   - Hero item + peer satellites → `focal-bubble`
   - Periodic/cyclical activity across sectors × rings → `radial-matrix`
   - Acyclic multi-stage flow conservation → `sankey`
   - Bilateral entity-to-entity flows (2–14 nodes) → `chord`

See [`references/chart-recipes.md`](references/chart-recipes.md) for exact required fields and minimal valid JSON specs.

## 3. Select an Art-Directed Theme (9 Systems + `auto`)

- **Light (6):** `editorial` (newsroom ivory/crimson), `kyoto` (washi/hanko seal/Mincho), `monocle` (champagne/gold hairline), `risograph` (Swiss grid/multiply inks), `architect` (drafting paper + 5 hatch `<pattern>` fills, colorblind-safe), `botanical` (copperplate double border/mineral tones).
- **Dark (3):** `blueprint` (Prussian cyanotype grid + `DWG` block), `instrument` (deep-space telemetry + dot matrix + soft glow), `phosphor` (CRT scanlines + monospace amber/green).
- **Adaptive Web:** `auto` emits static light hex attributes plus scoped `@media (prefers-color-scheme: dark)` overrides.

## 4. Typography, Scale & Annotation Rules

- **Insight-led headline:** state the takeaway, not `"X vs Y"`. Pair with units (`subtitle` or `yAxis.format`), `source`, and `highlight` when plotting >3 series.
- **Kicker casing (`kickerTransform`):** default `"auto"` uppercases only pure-ASCII editorial kickers; CJK/fullwidth text and technical tokens (`p99`, `24ms`, `metric_group=14`, `v0.1`) keep their original casing. Set `"none"` or `"uppercase"` to override.
- **Percentage contract:** `format: "percent"` treats numbers strictly as **`0..100` percentage points** (never auto-multiplies `0..1`). Bounds clamp cleanly to `[0, 100]` (or `[0, 1]` when all values are `<= 1`) unless negative/explicit out-of-range values exist.
- **Explicit axis bounds:** `yAxis.min` / `yAxis.max` pin the exact bound without padding expansion; `bar` still emits `truncated-bar-baseline` if zero is excluded.
- **Annotations:** callouts stay strictly inside `plotBox` and automatically avoid direct endpoint labels (`line`) and point labels (`scatter`).
- **Skewed `marimekko`:** set `otherThreshold` (e.g. `0.05`) inside `(0, 0.5)` and optional `otherLabel` to merge ≥2 non-highlighted tail columns into a trailing column with an automatic SVG footer note.

## 5. Workflows (CLI & MCP)

```bash
# Render spec to SVG (fail exit 2 on Anti-Slop linter error)
npx pressplot@0.2.0 render spec.json -o chart.svg --theme editorial --strict

# Render raw CSV with auto chart selection
npx pressplot@0.2.0 from-csv data.csv --type auto --title "Latency fell 61% after pooling" --source "Synthetic benchmark" -o chart.svg

# Lint spec as JSON
npx pressplot@0.2.0 lint spec.json --json

# Generate paired light/dark SVGs for GitHub README <picture>
npx pressplot@0.2.0 gallery --out docs/assets --pairs

# Render a multi-chart publication HTML report (requires pressplot >= 0.2.0; accepts up to 4 MiB stdin/file)
npx pressplot@0.2.0 report report.json -o report.html --theme editorial --layout tabs --theme-switch pair --strict
```

**MCP notes:** Exposes 7 tools including `pressplot_report` (requires `pressplot >= 0.2.0`). Start with `--output-dir <dir>` to enable sandboxed `.svg`/`.html` writes (`.html` only for `pressplot_report`; `overwrite: false` default; fail-closed without `--output-dir`). Omit `includeMarkup` when writing `outputPath` so JSON responses stay well below the 20 KiB inline limit.

**Pi notes:** Registers 5 tools including `pressplot_report` (requires `pressplot >= 0.2.0`). Set `PRESSPLOT_OUTPUT_DIR` (or `outputDir` option) to enable sandboxed `.html` writes; unconfigured `outputPath` requests fail closed with `WRITE_DISABLED`.

## 6. Multi-Chart Publication Reports (`ReportSpec`)

Use `pressplot report` / `pressplot_report` when assembling a narrative brief with **1–12 sections**, **1–24 plates**, hairline KPI strip (`<= 6`), masthead metadata (`<= 8`), editorial callouts, and `@media print` PDF support.
- Default `themeSwitch: "pair"` pre-renders 2 authentic art-faithful variants (primary + calibrated light/dark pair); use `"none"` for compact single-theme archives or `"all"` only when showcasing all 9 systems.
- Default `layout: "tabs"` provides keyboard-accessible ARIA magazine tabs plus an Expand All toggle; `"scroll"` outputs a continuous monograph.
- See [`references/report-cookbook.md`](references/report-cookbook.md) for a complete synthetic 4-plate JSON recipe and print/PDF checklist.

## 7. Pre-Delivery Quality Checklist
1. `pressplot lint` returns `score >= 85` and `errorCount === 0` (`--strict` exits `0`).
2. `bar` charts start at zero unless intentionally zoomed with explanation.
3. `slope` has exactly 2 periods; `sankey` flows are acyclic.
4. Title states the insight; subtitle or axis states units; `source` credits origin.
5. GitHub READMEs embed paired `-light.svg` / `-dark.svg` via `<picture>`.
