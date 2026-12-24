import Foundation
import AppKit
import SwiftUI
import ScreenCaptureKit
import ImageIO
import UniformTypeIdentifiers

// Standalone native macOS Fuel Capture helper for NoefLare Electron.
// Inherits ScreenCaptureKit + Apple Vision OCR + Overlay.swift continuous capture UX,
// communicating with Electron Main over newline-delimited JSON on stdout.

private func emitJSON(_ dict: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

private func clipRow(_ c: Clip) -> [String: Any] {
    [
        "id": c.id.uuidString,
        "text": c.text,
        "source": c.source,
        "context": c.context,
        "form": c.form ?? "",
        "topic": c.topic ?? "",
        "note": c.note,
        "originTitle": c.originTitle,
        "originUrl": c.originUrl,
        "originApp": c.originApp,
        "originBundleID": c.originBundleID,
        "sourceType": c.sourceType,
        "createdAt": c.date.timeIntervalSince1970 * 1000
    ]
}

enum HelperImage {
    static func load(_ url: URL) -> CGImage? {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(
            src, 0,
            [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 6000
            ] as CFDictionary
        )
    }

    static func example() -> CGImage? {
        let w = 1770, h = 1040
        guard let ctx = CGContext(
            data: nil, width: w, height: h,
            bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSColor(srgbRed: 1, green: 0.995, blue: 0.973, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: w, height: h).fill()
        let accent = NSColor(srgbRed: 0.635, green: 0.247, blue: 0.169, alpha: 1)
        let ink = NSColor(srgbRed: 0.129, green: 0.129, blue: 0.122, alpha: 1)
        func line(_ text: String, _ y: Int, _ size: CGFloat, _ color: NSColor, _ bold: Bool = false) {
            let font = NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
            (text as NSString).draw(at: NSPoint(x: 136, y: h - y), withAttributes: [.font: font, .foregroundColor: color])
        }
        line("NoefLare Electron    /    原生燃料捕捉体验", 132, 32, accent, true)
        accent.withAlphaComponent(0.26).setFill()
        NSRect(x: 136, y: h - 172, width: w - 272, height: 2).fill()
        line("阅读时，先留下打动你的那句话。", 342, 64, ink)
        line("写作时，再把它变成自己的语言。", 444, 64, ink)
        line("好的 AI 创作工具不是把对话框塞进侧边栏，而是让对话、语料与画布同频呼吸。", 600, 38, ink)
        line("点一句即收藏，拖过几个字收短语，右键拆词，按住 Shift 点选加备注。", 700, 38, ink)
        line("收下的每一条语料都会秒进右侧语料栏，并保留原始语境与可追溯引用。", 790, 38, ink)
        accent.withAlphaComponent(0.26).setFill()
        NSRect(x: 136, y: h - 865, width: w - 272, height: 2).fill()
        line("按 Esc 结束连摘返回 NoefLare 主工作台", 950, 30, accent)
        return ctx.makeImage()
    }
}

final class HelperApp: NSObject, NSApplicationDelegate {
    private let mode: String
    private let imagePath: String?
    private let excludePid: Int32?
    private var overlay: ScanSession?
    private var selection: ScreenSelection?
    private var savedClips: [UUID: Clip] = [:]

    init(mode: String, imagePath: String?, excludePid: Int32?) {
        self.mode = mode
        self.imagePath = imagePath
        self.excludePid = excludePid
        super.init()
    }

    private var currentScreen: NSScreen? {
        NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        switch mode {
        case "practice":
            if let img = HelperImage.example() {
                startOverlay(img, source: "NoefLare 练习", full: false, origin: CaptureOrigin())
            } else {
                emitJSON(["event": "error", "message": "无法生成练习画面"])
                NSApp.terminate(nil)
            }
        case "image":
            if let path = imagePath, let img = HelperImage.load(URL(fileURLWithPath: path)) {
                startOverlay(img, source: URL(fileURLWithPath: path).lastPathComponent, full: false, origin: CaptureOrigin())
            } else {
                emitJSON(["event": "error", "message": "无法读取所选图片"])
                NSApp.terminate(nil)
            }
        case "pick":
            pickScreen()
        case "scan":
            scanScreen()
        default:
            emitJSON(["event": "error", "message": "未知捕捉模式: \(mode)"])
            NSApp.terminate(nil)
        }
    }

    private func pickScreen() {
        NSApp.activate(ignoringOtherApps: true)
        let pending = ScreenSelection()
        selection = pending
        pending.present { [weak self] result in
            guard let self else { return }
            self.selection = nil
            switch result {
            case .success(.some(let image)):
                self.startOverlay(image, source: "燃料捕捉", full: false, origin: CaptureOrigin.capture(nil))
            case .success(nil):
                emitJSON(["event": "done", "message": ""])
                NSApp.terminate(nil)
            case .failure(let err):
                let hint = CGPreflightScreenCaptureAccess()
                    ? err.localizedDescription
                    : "尚未开启屏幕录制权限，请在「系统设置 → 隐私与安全性 → 录屏与系统录音」中勾选 NoefLare 后重试。"
                emitJSON(["event": "error", "message": hint])
                NSApp.terminate(nil)
            }
        }
    }

    private func scanScreen() {
        guard let screen = currentScreen,
              let screenID = screen.deviceDescription[.init("NSScreenNumber")] as? NSNumber else {
            emitJSON(["event": "error", "message": "未找到活动屏幕"])
            NSApp.terminate(nil)
            return
        }
        guard CGPreflightScreenCaptureAccess() else {
            // Fall back smoothly to macOS 14+ native window/screen picker so the user can still capture right away
            pickScreen()
            return
        }
        let front = NSWorkspace.shared.frontmostApplication
        let me = ProcessInfo.processInfo.processIdentifier
        let fromHost = (front?.processIdentifier == me) || (excludePid != nil && front?.processIdentifier == excludePid)
        var origin = fromHost ? CaptureOrigin() : CaptureOrigin.capture(front)
        let ownerName = fromHost ? "燃料捕捉" : (front?.localizedName ?? "燃料捕捉")
        let id = screenID.uint32Value
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                if fromHost { try await Task.sleep(for: .milliseconds(160)) }
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let display = content.displays.first(where: { $0.displayID == id }) else {
                    throw CocoaError(.fileReadUnknown)
                }
                let target = fromHost ? NSWorkspace.shared.frontmostApplication : front
                if fromHost { origin = CaptureOrigin.capture(target) }
                origin.fillWindowTitle(from: content.windows, for: target, display: display)
                let excluding = content.applications.filter {
                    $0.processID == me || (self.excludePid != nil && $0.processID == self.excludePid!)
                }
                let filter = SCContentFilter(display: display, excludingApplications: excluding, exceptingWindows: [])
                let config = SCStreamConfiguration()
                config.showsCursor = false
                config.width = Int(screen.frame.width * screen.backingScaleFactor)
                config.height = Int(screen.frame.height * screen.backingScaleFactor)
                let img = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
                self.startOverlay(img, source: ownerName, screen: screen, full: true, origin: origin)
            } catch {
                emitJSON(["event": "error", "message": error.localizedDescription])
                NSApp.terminate(nil)
            }
        }
    }

    private func startOverlay(_ img: CGImage, source: String, screen: NSScreen? = nil, full: Bool, origin: CaptureOrigin) {
        guard let target = screen ?? currentScreen else {
            emitJSON(["event": "error", "message": "未找到目标屏幕"])
            NSApp.terminate(nil)
            return
        }
        let session = ScanSession(
            image: img,
            screen: target,
            full: full,
            source: origin.appName.isEmpty ? source : origin.appName,
            store: { [weak self] input in
                guard let self else { return false }
                var clip = input
                origin.apply(to: &clip)
                self.savedClips[clip.id] = clip
                emitJSON(["event": "clip", "clip": clipRow(clip)])
                return true
            },
            remove: { [weak self] id in
                self?.savedClips.removeValue(forKey: id)
                emitJSON(["event": "undo", "id": id.uuidString])
            },
            finish: { [weak self] message, _ in
                self?.overlay = nil
                emitJSON(["event": "done", "message": message ?? ""])
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    NSApp.terminate(nil)
                }
            }
        )
        overlay = session
        session.begin()
    }
}

// Parse CLI flags
var mode = "status"
var imagePath: String? = nil
var excludePid: Int32? = nil
var i = 1
let args = CommandLine.arguments
while i < args.count {
    switch args[i] {
    case "--status": mode = "status"
    case "--request": mode = "request"
    case "--scan": mode = "scan"
    case "--practice": mode = "practice"
    case "--pick": mode = "pick"
    case "--image":
        mode = "image"
        if i + 1 < args.count { i += 1; imagePath = args[i] }
    case "--exclude-pid":
        if i + 1 < args.count { i += 1; excludePid = Int32(args[i]) }
    default: break
    }
    i += 1
}

if mode == "status" {
    emitJSON(["event": "status", "granted": CGPreflightScreenCaptureAccess()])
    exit(0)
}
if mode == "request" {
    let granted = CGRequestScreenCaptureAccess()
    emitJSON(["event": "status", "granted": granted || CGPreflightScreenCaptureAccess()])
    exit(0)
}

let app = NSApplication.shared
let delegate = HelperApp(mode: mode, imagePath: imagePath, excludePid: excludePid)
app.delegate = delegate
app.run()
