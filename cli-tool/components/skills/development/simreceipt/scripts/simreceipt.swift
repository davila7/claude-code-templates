// simreceipt — before/after receipts for UI changes in the iOS Simulator.
// MIT License. Only uses Foundation, CoreGraphics, ImageIO and CoreText.

import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

let version = "0.1.0"

// MARK: - Small helpers

struct Failure: Error { let message: String; let code: Int32 }

func fail(_ message: String, code: Int32 = 1) -> Failure { Failure(message: message, code: code) }

func eprint(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

@discardableResult
func run(_ args: [String], allowFailure: Bool = false) throws -> (status: Int32, out: String, err: String) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    p.arguments = args
    let o = Pipe(), e = Pipe()
    p.standardOutput = o
    p.standardError = e
    try p.run()
    let outData = o.fileHandleForReading.readDataToEndOfFile()
    let errData = e.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    let out = String(decoding: outData, as: UTF8.self)
    let err = String(decoding: errData, as: UTF8.self)
    if p.terminationStatus != 0 && !allowFailure {
        throw fail("`\(args.joined(separator: " "))` failed: \(err.trimmingCharacters(in: .whitespacesAndNewlines))")
    }
    return (p.terminationStatus, out, err)
}

let fm = FileManager.default
let root = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SIMRECEIPT_DIR"] ?? ".simreceipt",
               relativeTo: URL(fileURLWithPath: fm.currentDirectoryPath)).standardizedFileURL
var shotsDir: URL { root.appendingPathComponent("shots") }
var outDir: URL { root.appendingPathComponent("receipt") }

func ensureDirs() throws {
    try fm.createDirectory(at: shotsDir, withIntermediateDirectories: true)
    try fm.createDirectory(at: outDir, withIntermediateDirectories: true)
    let ignore = root.appendingPathComponent(".gitignore")
    if !fm.fileExists(atPath: ignore.path) {
        try "# created by simreceipt: keep screenshots out of git\nshots/\nreceipt/\n".write(to: ignore, atomically: true, encoding: .utf8)
    }
}

func sanitize(_ s: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
    let cleaned = String(s.lowercased().unicodeScalars.map { allowed.contains($0) ? Character($0) : "-" })
    return cleaned.isEmpty ? "screen" : cleaned
}

func relPath(_ url: URL) -> String {
    let cwd = URL(fileURLWithPath: fm.currentDirectoryPath).resolvingSymlinksInPath().path + "/"
    let path = url.resolvingSymlinksInPath().path
    return path.hasPrefix(cwd) ? String(path.dropFirst(cwd.count)) : path
}

// MARK: - Simulators

struct Device: Codable { let udid: String; let name: String; let state: String; var runtime: String? }

func bootedDevices() throws -> [Device] {
    let r = try run(["xcrun", "simctl", "list", "devices", "booted", "-j"])
    struct List: Codable { let devices: [String: [Device]] }
    let list = try JSONDecoder().decode(List.self, from: Data(r.out.utf8))
    var result: [Device] = []
    for (runtime, devs) in list.devices where runtime.hasPrefix("com.apple.CoreSimulator.SimRuntime.iOS-") {
        let parts = runtime.replacingOccurrences(of: "com.apple.CoreSimulator.SimRuntime.", with: "").split(separator: "-")
        let nums = parts.dropFirst().prefix { Int($0) != nil }
        let pretty = ([String(parts.first ?? "")] + (nums.isEmpty ? [] : [nums.joined(separator: ".")])).joined(separator: " ")
        for var d in devs where d.state == "Booted" { d.runtime = pretty; result.append(d) }
    }
    return result.sorted { $0.name < $1.name }
}

func resolveDevice(_ wanted: String?) throws -> Device {
    let booted = try bootedDevices()
    let want = wanted ?? ProcessInfo.processInfo.environment["SIMRECEIPT_DEVICE"]
    if let want, !want.isEmpty {
        if let d = booted.first(where: { $0.udid.caseInsensitiveCompare(want) == .orderedSame || $0.name.caseInsensitiveCompare(want) == .orderedSame }) {
            return d
        }
        throw fail("No booted simulator matches \"\(want)\". Booted: " + (booted.isEmpty ? "none" : booted.map { "\($0.name) (\($0.udid))" }.joined(separator: ", ")))
    }
    if booted.count == 1 { return booted[0] }
    if booted.isEmpty { throw fail("No booted simulator. Boot one, install your app, then snap again.") }
    let list = booted.map { "  --device \($0.udid)   # \($0.name), \($0.runtime ?? "")" }.joined(separator: "\n")
    throw fail("\(booted.count) simulators are booted; pick one (or set SIMRECEIPT_DEVICE):\n\(list)", code: 2)
}

// MARK: - Shots

struct ShotMeta: Codable {
    let screen: String, phase: String, device: String, udid: String, runtime: String
    let takenAt: String, gitCommit: String?, gitDirty: Bool?
}

func gitInfo() -> (String?, Bool?) {
    guard let head = try? run(["git", "rev-parse", "--short", "HEAD"], allowFailure: true), head.status == 0 else { return (nil, nil) }
    let dirty = (try? run(["git", "status", "--porcelain"], allowFailure: true))?.out.isEmpty == false
    return (head.out.trimmingCharacters(in: .whitespacesAndNewlines), dirty)
}

func shotURL(_ screen: String, _ phase: String) -> URL { shotsDir.appendingPathComponent("\(screen).\(phase).png") }
func metaURL(_ screen: String, _ phase: String) -> URL { shotsDir.appendingPathComponent("\(screen).\(phase).json") }

func readMeta(_ screen: String, _ phase: String) -> ShotMeta? {
    guard let d = try? Data(contentsOf: metaURL(screen, phase)) else { return nil }
    return try? JSONDecoder().decode(ShotMeta.self, from: d)
}

func snap(phase: String, screen: String, device wanted: String?, delay: Double) throws {
    try ensureDirs()
    let d = try resolveDevice(wanted)
    if delay > 0 { Thread.sleep(forTimeInterval: delay) }
    let url = shotURL(screen, phase)
    try? fm.removeItem(at: url)
    try run(["xcrun", "simctl", "io", d.udid, "screenshot", "--type=png", url.path])
    let (commit, dirty) = gitInfo()
    let meta = ShotMeta(screen: screen, phase: phase, device: d.name, udid: d.udid, runtime: d.runtime ?? "",
                        takenAt: ISO8601DateFormatter().string(from: Date()), gitCommit: commit, gitDirty: dirty)
    let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys]
    try enc.encode(meta).write(to: metaURL(screen, phase))
    print("\(phase) · \(screen) · \(d.name) (\(d.runtime ?? "")) → \(relPath(url))")
    if phase == "before" {
        try? fm.removeItem(at: shotURL(screen, "after")); try? fm.removeItem(at: metaURL(screen, "after"))
        print("Next: change the code, build, install and relaunch the app, then `simreceipt snap after\(screen == "screen" ? "" : " " + screen)`.")
    } else {
        if let b = readMeta(screen, "before"), b.udid != d.udid {
            eprint("warning: before was taken on \(b.device) (\(b.udid)), after on \(d.name). Compare will be meaningless.")
        }
        if !fm.fileExists(atPath: shotURL(screen, "before").path) {
            eprint("warning: no `before` for \"\(screen)\" yet.")
        }
        print("Next: `simreceipt compare`.")
    }
}

// MARK: - Images

func loadImage(_ url: URL) throws -> CGImage {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { throw fail("Cannot read \(url.path)") }
    return img
}

func rgba(_ img: CGImage) -> [UInt8] {
    let w = img.width, h = img.height
    var buf = [UInt8](repeating: 0, count: w * h * 4)
    buf.withUnsafeMutableBytes { ptr in
        let ctx = CGContext(data: ptr.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    return buf // row 0 = top of image
}

struct DiffResult { let changed: Int; let faint: Int; let total: Int; let bbox: CGRect?; let mask: [Bool] }

func diff(_ a: CGImage, _ b: CGImage, ignoreTop: Double, threshold: Int = 24) -> DiffResult {
    let w = a.width, h = a.height
    let pa = rgba(a), pb = rgba(b)
    let skip = Int(Double(h) * ignoreTop)
    var mask = [Bool](repeating: false, count: w * h)
    var changed = 0, faint = 0, minX = w, minY = h, maxX = -1, maxY = -1
    for y in skip..<h {
        for x in 0..<w {
            let i = (y * w + x) * 4
            let d = max(abs(Int(pa[i]) - Int(pb[i])), abs(Int(pa[i+1]) - Int(pb[i+1])), abs(Int(pa[i+2]) - Int(pb[i+2])))
            if d > threshold {
                mask[y * w + x] = true; changed += 1
                minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
            } else if d > 0 {
                faint += 1
            }
        }
    }
    let bbox = changed > 0 ? CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1) : nil
    return DiffResult(changed: changed, faint: faint, total: w * (h - skip), bbox: bbox, mask: mask)
}

func changesImage(after: CGImage, mask: [Bool]) -> CGImage {
    let w = after.width, h = after.height
    var px = rgba(after)
    // Dilate the mask a little so one-pixel text changes survive downscaling.
    let r = max(1, w / 300)
    var grown = mask
    for y in 0..<h { for x in 0..<w where mask[y * w + x] {
        for dy in -r...r { for dx in -r...r {
            let nx = x + dx, ny = y + dy
            if nx >= 0, ny >= 0, nx < w, ny < h { grown[ny * w + nx] = true }
        } }
    } }
    for i in 0..<(w * h) {
        let o = i * 4
        if grown[i] {
            px[o] = 255; px[o+1] = 45; px[o+2] = 85; px[o+3] = 255
        } else {
            let g = (Int(px[o]) * 30 + Int(px[o+1]) * 59 + Int(px[o+2]) * 11) / 100
            let v = UInt8(min(255, 170 + g / 3))
            px[o] = v; px[o+1] = v; px[o+2] = v; px[o+3] = 255
        }
    }
    let provider = CGDataProvider(data: Data(px) as CFData)!
    return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                   space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                   provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)!
}

func makeContext(_ w: Int, _ h: Int) -> CGContext {
    CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

/// Draws text with its baseline at `y` (CoreGraphics coordinates, origin bottom-left), centred on `cx`.
func drawText(_ ctx: CGContext, _ text: String, cx: CGFloat, y: CGFloat, size: CGFloat, color c: CGColor, bold: Bool = true) {
    let font = CTFontCreateUIFontForLanguage(bold ? .emphasizedSystem : .system, size, nil)!
    let attr = NSAttributedString(string: text, attributes: [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): c,
        NSAttributedString.Key(kCTKernAttributeName as String): size * 0.08,
    ])
    let line = CTLineCreateWithAttributedString(attr)
    let width = CTLineGetTypographicBounds(line, nil, nil, nil)
    ctx.textPosition = CGPoint(x: cx - CGFloat(width) / 2, y: y)
    CTLineDraw(line, ctx)
}

/// Draws `img` scaled into `rect` (top-left origin in `canvasH` space) with rounded corners.
func drawPanel(_ ctx: CGContext, _ img: CGImage, x: CGFloat, top: CGFloat, w: CGFloat, h: CGFloat, canvasH: CGFloat) {
    let rect = CGRect(x: x, y: canvasH - top - h, width: w, height: h)
    let radius = w * 0.075
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -4), blur: 18, color: color(0x000000, 0.18))
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
    ctx.setFillColor(color(0xffffff)); ctx.fillPath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)); ctx.clip()
    ctx.interpolationQuality = .high
    ctx.draw(img, in: rect)
    ctx.restoreGState()
    ctx.addPath(CGPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerWidth: radius, cornerHeight: radius, transform: nil))
    ctx.setStrokeColor(color(0x000000, 0.12)); ctx.setLineWidth(1); ctx.strokePath()
}

func writePNG(_ img: CGImage, _ url: URL) throws {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw fail("Cannot write \(url.path)") }
    CGImageDestinationAddImage(dest, img, nil)
    guard CGImageDestinationFinalize(dest) else { throw fail("Cannot write \(url.path)") }
}

func scaled(_ img: CGImage, width: Int) -> CGImage {
    let h = Int((Double(img.height) * Double(width) / Double(img.width)).rounded())
    let ctx = makeContext(width, h)
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: width, height: h))
    return ctx.makeImage()!
}

func labelled(_ img: CGImage, _ label: String, accent: UInt32) -> CGImage {
    let w = img.width, h = img.height
    let ctx = makeContext(w, h)
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    let size = CGFloat(w) * 0.05
    let pillW = size * 5.2, pillH = size * 1.9
    let pill = CGRect(x: (CGFloat(w) - pillW) / 2, y: CGFloat(h) - pillH - CGFloat(h) * 0.07, width: pillW, height: pillH)
    ctx.addPath(CGPath(roundedRect: pill, cornerWidth: pillH / 2, cornerHeight: pillH / 2, transform: nil))
    ctx.setFillColor(color(accent, 0.92)); ctx.fillPath()
    drawText(ctx, label.uppercased(), cx: pill.midX, y: pill.minY + pillH * 0.33, size: size, color: color(0xffffff))
    return ctx.makeImage()!
}

func writeGIF(_ frames: [CGImage], _ url: URL, delay: Double) throws {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, frames.count, nil) else { throw fail("Cannot write \(url.path)") }
    CGImageDestinationSetProperties(dest, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
    for f in frames {
        CGImageDestinationAddImage(dest, f, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: delay]] as CFDictionary)
    }
    guard CGImageDestinationFinalize(dest) else { throw fail("Cannot write \(url.path)") }
}

// MARK: - Compare

struct ScreenResult { let screen: String; let png: URL; let gif: URL; let percent: Double?; let faint: Int; let bbox: CGRect?; let size: (Int, Int); let before: ShotMeta?; let after: ShotMeta? }

func compareScreen(_ screen: String, ignoreTop: Double) throws -> ScreenResult {
    let bURL = shotURL(screen, "before"), aURL = shotURL(screen, "after")
    guard fm.fileExists(atPath: bURL.path) else { throw fail("No `before` for \"\(screen)\". Run `simreceipt snap before \(screen)` first.") }
    guard fm.fileExists(atPath: aURL.path) else { throw fail("No `after` for \"\(screen)\". Run `simreceipt snap after \(screen)` first.") }
    if let bm = readMeta(screen, "before"), let am = readMeta(screen, "after"), bm.udid != am.udid {
        throw fail("\"\(screen)\": before was taken on \(bm.device) (\(bm.udid)) and after on \(am.device) (\(am.udid)). Snap both on the same simulator (use --device) and compare again.")
    }
    let before = try loadImage(bURL), after = try loadImage(aURL)
    let same = before.width == after.width && before.height == after.height
    let d: DiffResult? = same ? diff(before, after, ignoreTop: ignoreTop) : nil

    // Three panels when sizes match (Before, After, Changes), two otherwise.
    var panels: [(String, CGImage)] = [("Before", before), ("After", after)]
    if let d { panels.append(("Changes", changesImage(after: after, mask: d.mask))) }
    let panelW: CGFloat = 520, gap: CGFloat = 44, margin: CGFloat = 48, header: CGFloat = 78, bottom: CGFloat = 52
    let panelH = (panels.map { CGFloat($0.1.height) / CGFloat($0.1.width) }.max() ?? 2.17) * panelW
    let W = Int(margin * 2 + panelW * CGFloat(panels.count) + gap * CGFloat(panels.count - 1))
    let H = Int(header + panelH + bottom)
    let ctx = makeContext(W, H)
    ctx.setFillColor(color(0xf4f4f6)); ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
    for (i, (label, img)) in panels.enumerated() {
        let x = margin + CGFloat(i) * (panelW + gap)
        let h = panelW * CGFloat(img.height) / CGFloat(img.width)
        let labelColor: UInt32 = label == "Changes" ? 0xd92d4f : 0x3a3a3c
        drawText(ctx, label.uppercased(), cx: x + panelW / 2, y: CGFloat(H) - header + 26, size: 20, color: color(labelColor))
        drawPanel(ctx, img, x: x, top: header, w: panelW, h: h, canvasH: CGFloat(H))
    }
    var caption = screen
    if let d {
        let pct = Double(d.changed) / Double(max(1, d.total)) * 100
        caption += d.changed == 0 && d.faint > 0 ? " · changes below diff threshold" : String(format: " · %.2f%% of pixels changed", pct)
        if ignoreTop > 0 { caption += " · status bar ignored" }
    } else {
        caption += " · sizes differ (\(before.width)×\(before.height) vs \(after.width)×\(after.height)), no pixel diff"
    }
    drawText(ctx, caption, cx: CGFloat(W) / 2, y: 20, size: 15, color: color(0x8e8e93), bold: false)
    let png = outDir.appendingPathComponent("\(screen).png")
    try writePNG(ctx.makeImage()!, png)

    let gif = outDir.appendingPathComponent("\(screen).gif")
    let gw = 360
    try writeGIF([labelled(scaled(before, width: gw), "Before", accent: 0x3a3a3c),
                  labelled(scaled(after, width: gw), "After", accent: 0xd92d4f)], gif, delay: 1.1)

    let pct = d.map { Double($0.changed) / Double(max(1, $0.total)) * 100 }
    return ScreenResult(screen: screen, png: png, gif: gif, percent: pct, faint: d?.faint ?? 0, bbox: d?.bbox, size: (after.width, after.height),
                        before: readMeta(screen, "before"), after: readMeta(screen, "after"))
}

func describeRegion(_ r: CGRect, _ size: (Int, Int)) -> String {
    let (w, h) = (Double(size.0), Double(size.1))
    let cy = Double(r.midY) / h, cx = Double(r.midX) / w
    let vert = cy < 0.33 ? "top" : (cy < 0.66 ? "middle" : "bottom")
    let horiz = Double(r.width) / w > 0.6 ? "" : (cx < 0.33 ? "-left" : (cx < 0.66 ? "" : "-right"))
    return String(format: "%@%@ (x %d–%d, y %d–%d px; %.0f%%×%.0f%% of the screen)", vert, horiz,
                  Int(r.minX), Int(r.maxX), Int(r.minY), Int(r.maxY), Double(r.width) / w * 100, Double(r.height) / h * 100)
}

func compare(screens wanted: [String], ignoreTop: Double, expectChange: Bool, open: Bool) throws {
    try ensureDirs()
    var screens = wanted.map(sanitize)
    if screens.isEmpty {
        let files = (try? fm.contentsOfDirectory(atPath: shotsDir.path)) ?? []
        screens = Array(Set(files.filter { $0.hasSuffix(".after.png") }.map { String($0.dropLast(".after.png".count)) })).sorted()
        if screens.isEmpty { throw fail("Nothing to compare. Use `simreceipt snap before` and `simreceipt snap after` first.") }
    }
    let results = try screens.map { try compareScreen($0, ignoreTop: ignoreTop) }

    var md = "## Visual receipt\n\n"
    if let m = results.first?.after { md += "\(m.device) · \(m.runtime)\n\n" }
    md += "| Screen | Changed | Where |\n|---|---|---|\n"
    for r in results {
        let pct = r.percent.map { String(format: "%.2f%%", $0) } ?? "n/a (size changed)"
        let where_ = r.bbox.map { describeRegion($0, r.size) } ?? (r.percent == nil ? "–" : (r.faint > 0 ? "changes below diff threshold" : "no visible change"))
        md += "| \(r.screen) | \(pct) | \(where_) |\n"
    }
    md += "\n"
    for r in results {
        md += "### \(r.screen)\n\n![\(r.screen): before, after, changes](\(r.png.lastPathComponent))\n\n"
    }
    if let b = results.first?.before, let a = results.first?.after, let bc = b.gitCommit, let ac = a.gitCommit {
        md += "<sub>before: \(bc)\(b.gitDirty == true ? "+dirty" : "") · after: \(ac)\(a.gitDirty == true ? "+dirty" : "") · made with simreceipt</sub>\n"
    } else {
        md += "<sub>made with simreceipt</sub>\n"
    }
    let mdURL = outDir.appendingPathComponent("receipt.md")
    try md.write(to: mdURL, atomically: true, encoding: .utf8)

    var unchanged: [String] = [], faintOnly: [String] = []
    for r in results {
        let pct = r.percent.map { String(format: "%.2f%%", $0) } ?? "size changed"
        print("\(r.screen): \(pct) changed" + (r.bbox.map { " · " + describeRegion($0, r.size) } ?? ""))
        print("  image: \(relPath(r.png))")
        print("  gif:   \(relPath(r.gif))")
        if r.percent == 0 { if r.faint > 0 { faintOnly.append(r.screen) } else { unchanged.append(r.screen) } }
    }
    print("  markdown: \(relPath(mdURL))")
    if !unchanged.isEmpty {
        eprint("\nNO VISIBLE CHANGE on: \(unchanged.joined(separator: ", ")).")
        eprint("If you expected one: was the new build installed AND relaunched, and is the same screen showing?")
    }
    if !faintOnly.isEmpty {
        eprint("\nChanges below the diff threshold on: \(faintOnly.joined(separator: ", ")) (pixels differ by a few color steps, too faint to highlight). Look at the image to confirm it is the change you meant.")
    }
    if open { _ = try? run(["open", outDir.path], allowFailure: true) }
    if expectChange && !unchanged.isEmpty { throw Failure(message: "", code: 3) }
}

// MARK: - CLI

let usage = """
simreceipt \(version) — before/after receipts for UI changes in the iOS Simulator

USAGE
  simreceipt snap before [screen] [--device <udid|name>] [--delay <s>]
  simreceipt snap after  [screen] [--device <udid|name>] [--delay <s>]
  simreceipt compare [screen...] [--include-status-bar] [--expect-change] [--open]
  simreceipt list | devices | reset | --version

FLOW
  1. Before touching UI code:        simreceipt snap before settings
  2. Edit, build, install, relaunch:  (xcodebuild … && xcrun simctl install/launch …)
  3. Same screen again:               simreceipt snap after settings
  4. Get the receipt:                 simreceipt compare

Files go to ./.simreceipt (git-ignored automatically; override with SIMRECEIPT_DIR).
compare writes <screen>.png (before | after | changes), <screen>.gif and receipt.md.
--expect-change exits with 3 when a screen has identical pixels (faint, sub-threshold changes are reported but do not fail).
With several booted simulators pass --device or set SIMRECEIPT_DEVICE.
"""

func main() throws {
    var args = Array(CommandLine.arguments.dropFirst())
    func option(_ name: String) -> String? {
        guard let i = args.firstIndex(of: name) else { return nil }
        guard i + 1 < args.count else { args.remove(at: i); return nil }
        let v = args[i + 1]; args.removeSubrange(i...(i + 1)); return v
    }
    func flag(_ name: String) -> Bool {
        guard let i = args.firstIndex(of: name) else { return false }
        args.remove(at: i); return true
    }
    if args.isEmpty || flag("-h") || flag("--help") || args.first == "help" { print(usage); return }
    if flag("--version") || args.first == "version" { print(version); return }
    let cmd = args.removeFirst()
    switch cmd {
    case "snap":
        let device = option("--device")
        let delay = Double(option("--delay") ?? "0") ?? 0
        guard let phase = args.first, phase == "before" || phase == "after" else { throw fail("Usage: simreceipt snap before|after [screen]") }
        try snap(phase: phase, screen: sanitize(args.count > 1 ? args[1] : "screen"), device: device, delay: delay)
    case "compare":
        let include = flag("--include-status-bar")
        let expect = flag("--expect-change"), open = flag("--open")
        var top = include ? 0 : 0.065
        if let raw = option("--ignore-top") {
            guard let v = Double(raw), v.isFinite, v >= 0, v < 1 else { throw fail("--ignore-top must be a number in [0, 1), got \"\(raw)\".") }
            top = v
        }
        try compare(screens: args, ignoreTop: top, expectChange: expect, open: open)
    case "list":
        let files = ((try? fm.contentsOfDirectory(atPath: shotsDir.path)) ?? []).filter { $0.hasSuffix(".png") }.sorted()
        if files.isEmpty { print("No shots yet.") }
        for f in files { print(relPath(shotsDir.appendingPathComponent(f))) }
    case "devices":
        let devs = try bootedDevices()
        if devs.isEmpty { print("No booted simulators.") }
        for d in devs { print("\(d.udid)  \(d.name)  (\(d.runtime ?? ""))") }
    case "reset":
        try? fm.removeItem(at: shotsDir); try? fm.removeItem(at: outDir)
        print("Cleared \(relPath(root)).")
    default:
        throw fail("Unknown command \"\(cmd)\".\n\n\(usage)")
    }
}

setvbuf(stdout, nil, _IOLBF, 0)
do { try main() } catch let f as Failure {
    if !f.message.isEmpty { eprint("simreceipt: \(f.message)") }
    exit(f.code)
} catch {
    eprint("simreceipt: \(error)")
    exit(1)
}
