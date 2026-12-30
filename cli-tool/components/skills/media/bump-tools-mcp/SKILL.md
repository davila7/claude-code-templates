---
name: bump-tools-mcp
description: >-
  Run all 36 free non-AI music mastering, LUFS loudness, Track Report, Cover Art Studio, Stem Prep, royalty CSV auditing, Spotify bot forensics, smart-link CAPI, TagLock beat watermarking, MixTranslate, ZeroWUP STFT repair, CrateVault, RawTake vocal review, SlowTab, StickBridge DJ migration, StageCue click stems, Tuner & Drone, RigPhysics pedalboard/string physics, SerialBench 18-brand serial decoding, PluginCapsule DAW audit, BPM/Key, MIDI and promo clip tools via Bump.fm's Remote Streamable HTTP MCP server.
license: MIT
compatibility: Works with any Streamable HTTP MCP client (Claude Code, Claude Desktop, ChatGPT, Cursor, Windsurf, VS Code Copilot, Codex, Antigravity, OpenClaw). Free Bump.fm Artist Account required for tool calls.
metadata:
  author: Bump.fm
  version: "3.1.0"
  homepage: https://tools.bump.fm/mcp
  repository: https://github.com/BumpIntoPresent/bump-tools-mcp
---

# Bump.fm Artist Audio & Rig Tools MCP (All 36 Tools)

Remote Streamable HTTP MCP skill powered by **[tools.bump.fm](https://tools.bump.fm)** — free with a **Bump.fm Artist Account**.

- **Remote MCP Endpoint:** `https://tools.bump.fm/api/mcp`
- **Connect Portal & Bearer Key:** `https://tools.bump.fm/mcp`
- **Free Bump.fm Artist Account:** `https://bumpstart.bump.fm/submit`
- **OAuth 2.1 Discovery:** `https://tools.bump.fm/.well-known/oauth-protected-resource`
- **Server Card:** `https://tools.bump.fm/.well-known/mcp/server-card.json`

## Authentication Workflow

1. Create a free Bump.fm Artist Account at https://bumpstart.bump.fm/submit.
2. Connect via OAuth 2.1 (automatic in Claude, ChatGPT, Cursor, VS Code) OR mint a `bump_mcp_v1...` Bearer token at https://tools.bump.fm/mcp.
3. Pass `Authorization: Bearer <token>` on `tools/call`. `initialize` and `tools/list` are open without auth.

## Included Tools (36)

| Tool Name | Title | Purpose |
| :--- | :--- | :--- |
| `bump_track_report` | Track Report | Full pre-release song check in one call: LUFS, true peak, clipping, stereo/mono, silence, Fake-FLAC cutoff, BPM, key and best 15s hook. |
| `bump_quick_master` | Quick Master | Stereo mastering chain (tone, glue compression, warmth, width, true-peak limiter) with Clean/Warm/Open/Loud presets and optional WAV output. |
| `bump_lufs_loudness_meter` | LUFS Loudness Meter | EBU R128 integrated/short-term LUFS, loudness range, 4x true peak, Spotify/Apple/YouTube/Tidal/Amazon/Deezer playback deltas and WAV normalization. |
| `bump_release_readiness_checker` | Release Readiness & Splits | Distributor master & cover audit (TuneCore/CD Baby/Spotify), streaming payout estimator, and printable 100% collaborator Split Sheet PDF. |
| `bump_cover_art_studio` | Cover Art Studio | Check JPG/PNG cover artwork against store rules (3000²/4000², CMYK, zoom, banned URLs/handles/prices/store names) + safe zones for all 7 social/Canvas sizes. |
| `bump_music_metadata_tagger` | Metadata & Cover Art | Read and write lossless MP3 ID3v2, WAV RIFF, FLAC Vorbis and M4A tags + embedded cover art without re-encoding audio. |
| `bump_audio_converter` | Lossless Audio Converter | Filtered WAV sample-rate conversion (44.1–96 kHz), 16-bit dithered / 24-bit depth conversion, mono/stereo fold-down and clipping guard. |
| `bump_release_planner` | Release Planner | Turn any release date into a dated rollout checklist (mix, upload, Spotify playlist pitch deadlines) and export an `.ics` calendar. |
| `bump_royalty_ledger` | RoyaltyLedger | Parse DistroKid/CD Baby/TuneCore/LANDR/RouteNote CSV/TSV statements, flag $0 payouts & YouTube Red gaps, reconcile splits, draft SoundExchange LOD & ISRC diffs. |
| `bump_playlist_forensics` | Playlist Forensics | Spotify for Artists daily CSV Z-score bot-spike audit, save-rate/SPL anomaly check, distributor/Spotify dispute drafts and playlist tracklist risk checks. |
| `bump_click_bridge` | ClickBridge | Compile a <15KB standalone release smart-link HTML page, audit store links, build Meta Pixel + CAPI deduplicated payloads and calculate Cost-Per-Stream. |
| `bump_direct_beat` | DirectBeat | Mix audible TagLock watermarks into WAV beat previews, measure separation resilience and generate 0%-commission lease/exclusive beat license templates. |
| `bump_mix_translate` | MixTranslate | Check mono compatibility band-by-band, phone/laptop/car/TV/club tonal translation, room resonance modes and Room EQ Wizard (REW) `.txt` analysis. |
| `bump_zerowup_dsp` | ZeroWUP Audio Repair | Detect and remove 50/60 Hz mains hum, steady noise, clicks and clipping via 2048-pt Hann STFT DSP with vocal/podcast/vinyl/mix presets. |
| `bump_audio_spectrogram_inspector` | Spectrogram & Phase | FFT spectrum inspection, 16 kHz lossy MP3 transcode detection, strongest frequency peaks and per-band stereo phase correlation. |
| `bump_bpm_key_finder` | BPM & Key Finder | Detect tempo, musical key, Camelot code, tuning cents and compute harmonic DJ mashup pitch/speed plan for two songs. |
| `bump_bpm_delay_calculator` | Delay & Reverb Times | Straight, dotted and triplet ms/Hz delay matrices, reverb pre-delay/RT60 times and polyrhythm beat grids from any BPM. |
| `bump_vocal_range_finder` | Vocal Range Finder | Detect sustained vocal notes from WAV audio or classify lowest/highest notes into octave span, tessitura and voice type. |
| `bump_stem_prep` | Stem Prep | Audit multitrack stems for clipping, silence, DC offset, duplicates, rate/length mismatches; auto-group & rename files; generate mixer session sheets. |
| `bump_beat_chopper_sampler` | Beat Chopper | Slice WAV loops into 9 MPC pads via transient detection, equal grid or Rhythm Roulette with pad timings and chop exports. |
| `bump_audio_to_midi` | Audio to MIDI | Transcribe monophonic melodies and chords from WAV audio into quantized MIDI notes and Base64 Standard MIDI (`.mid`) files. |
| `bump_chord_progression_generator` | Chord Progressions | Generate voice-led genre chord progressions in any key and tempo with downloadable Standard MIDI (`.mid`) output. |
| `bump_lyric_rhyme_studio` | Lyric & Rhyme Studio | Count syllables per line, measure meter/cadence consistency, map rhyme schemes and find perfect/slant/multi-syllable rhymes (55k+ dictionary). |
| `bump_crate_vault` | CrateVault | Classify WAV samples (one-shot/loop, BPM, key), locate missing DAW samples across file lists and build non-destructive duplicate cleanup scripts. |
| `bump_raw_take` | RawTake Vocal Review | Review a solo vocal recording for per-note pitch accuracy, drift, scoops, vibrato (without penalizing vibrato) and mic/AGC problems. |
| `bump_slow_tab` | SlowTab Practice Plan | Build progressive tempo speed-ramp schedules, compute slowed/transposed tuning math and format structured practice sheets. |
| `bump_stick_bridge` | StickBridge | Convert DJ libraries between Rekordbox XML, Traktor NML, VirtualDJ XML, M3U8 and CSV; audit CDJ USB compatibility, FAT32 names and Fake-FLAC WAVs. |
| `bump_stage_cue` | StageCue | Transpose ChordPro/lyric charts, find capo positions, write Nashville numbers and synthesize stereo L-backing / R-click+chime live WAV stems. |
| `bump_tuner` | Tuner & Drone | 41 tunings across 9 instruments at any A4 (415–466 Hz), single-note WAV pitch/cents detection and pure/equal-temperament practice drone synthesis. |
| `bump_rig_physics` | RigPhysics Workbench | Validate pedalboard power (238 pedals, 25 PSUs), solve multi-scale string tension, sum DIY BOMs and generate true-size enclosure drill SVG/DXF templates. |
| `bump_serial_bench` | SerialBench Lookup | Decode serial numbers across 18 guitar/bass/pedal/amp/drum/brass brands with source rules, hands-on counterfeit checklists and post-repair valuation. |
| `bump_plugin_capsule` | PluginCapsule | Extract plugin lists from Ableton `.als`, Reaper `.rpp`, DAWproject, Studio One/FL/Cubase & Pro Tools exports and diff against installed plugins. |
| `bump_viral_hook_clipper` | Hook Clipper | Rank highest-energy 15s, 30s and 60s TikTok/Reels/Bumpstart promo hooks and export faded WAV clips. |
| `bump_music_visualizer` | Lyric Captions & Visualizer | Generate timed `.LRC`, `.SRT` and `.VTT` lyric captions plus 9:16/16:9 audio visualizer plans. |
| `bump_pitch_speed_changer` | Pitch, Speed & Reverb | Semitone/tempo transposition math (Slowed+Reverb, Nightcore) and WSOLA time-stretched WAV rendering. |
| `bump_audio_trimmer_looper` | Trimmer & Looper | Zero-crossing audio trimming, cosine fade-in/out curves and equal-power crossfaded seamless loops. |

## Recommended Agent Workflows

- Run `bump_track_report` on my WAV master and list what to fix before uploading to DistroKid.
- Audit my DistroKid royalty CSV with `bump_royalty_ledger` and flag missing payouts.
- Validate my 9-pedal guitar board against a Strymon Zuma with `bump_rig_physics`.
