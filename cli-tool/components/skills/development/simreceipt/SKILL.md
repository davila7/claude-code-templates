---
name: simreceipt
description: Capture a before/after visual receipt of any UI change in an iOS app running in the iOS Simulator. Use it BEFORE editing, whenever you are about to change SwiftUI/UIKit code that affects what is on screen (layout, colors, copy, spacing, a UI bug fix), when the person asks for a before/after or screenshots for a PR, or when you need proof that a visual fix actually reached the simulator.
---

# simreceipt: before/after receipts for UI changes

`simreceipt` takes a screenshot of the booted iOS Simulator before and after your change and produces
a side-by-side image (before | after | changes), a GIF and a markdown summary that can go into a PR.
It also tells you **where** pixels changed and fails loudly when nothing changed, so you never claim
a visual fix that never reached the screen.

## The CLI

Use `simreceipt` if it is on PATH. Otherwise run the script that ships next to this file through bash (installers do not keep the executable bit):
`bash <this skill's directory>/scripts/simreceipt`. The first run compiles a small Swift binary (a few
seconds, needs Xcode). Nothing else to install.

## Workflow (follow it every time you change UI)

1. **Before editing UI code**, make sure the app is running on the screen you are about to change, then:
   `simreceipt snap before <screen>` (`<screen>` is a short name like `settings`, `checkout`; repeat for each screen you will touch).
2. Make the change. Build, **install and relaunch** the app on the same simulator, and navigate back to the same screen
   (same scroll position, same data). A build alone is not enough: the old binary keeps running until you reinstall and relaunch.
3. `simreceipt snap after <screen>` (use `--delay 1` if the screen animates in).
4. `simreceipt compare <screen>... --expect-change` (pass the same screen names you captured in this workflow; with no names it compares every saved `after`, including old ones)
5. **Read the output and check it**:
   - `NO VISIBLE CHANGE` / exit code 3 → the pixels are identical, so the fix is not on screen. Do not report success. Check install, relaunch, screen, then snap `after` again.
   - `changes below diff threshold` → pixels differ only by a few color steps (e.g. a very subtle tint); not a failure, but look at the image and describe it as subtle.
   - The `Where` region should match the area you meant to change. A change in an unexpected region is a regression: look at the image.
   - Open the image whose path `compare` prints (default `.simreceipt/receipt/<screen>.png`; `SIMRECEIPT_DIR` moves it) and look at it yourself before you describe the result.
6. Report to the person with the path of the image and the one-line summary per screen. For a PR, paste
   the `receipt.md` that `compare` prints and attach the PNG/GIF. The markdown links the images by relative filename, which does not resolve in a PR: upload each image to GitHub and replace each relative link with its uploaded URL.

## Notes

- Several booted iOS simulators: pass `--device <udid or name>` or set `SIMRECEIPT_DEVICE`. Never guess; `simreceipt devices` lists them.
- Files live in `./.simreceipt/` (auto git-ignored). `simreceipt reset` clears them. `snap before` overwrites the old pair for that screen.
- The top 6.5% (status bar: clock, battery) is ignored in the diff; `--include-status-bar` turns that off.
- Only the iOS Simulator is supported. For a real iPhone, say so instead of improvising.
