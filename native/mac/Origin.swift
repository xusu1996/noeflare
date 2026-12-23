import AppKit
import ApplicationServices
import ScreenCaptureKit

/// A single snapshot, taken on an explicit capture request. Never ask for AX access.
struct CaptureOrigin {
    private(set) var appName = ""
    private(set) var bundleID = ""
    private(set) var title = ""
    private(set) var url = ""
    private var isScreen = false

    init() {}

    static func capture(_ app: NSRunningApplication?) -> CaptureOrigin {
        var value = CaptureOrigin()
        value.isScreen = true
        guard let app, !app.isTerminated,
              app.processIdentifier != ProcessInfo.processInfo.processIdentifier else { return value }
        value.appName = app.localizedName ?? ""
        value.bundleID = app.bundleIdentifier ?? ""
        guard AXIsProcessTrusted(), app.isActive else { return value }
        let axApp = AXUIElementCreateApplication(app.processIdentifier)
        let deadline = ProcessInfo.processInfo.systemUptime + 0.10
        guard let window = element(axApp, kAXFocusedWindowAttribute, deadline) else { return value }
        value.title = attribute(window, kAXTitleAttribute, deadline) as? String ?? ""
        // Only inspect an active document attribute. Never inspect editable fields, browser
        // history or other tabs. Do not infer web addresses from recognized screen text.
        if let url = document(window, deadline) {
            value.url = url
        } else if Clip.kind(value.appName) == "web",
                  let uri = webDocument(window, deadline) {
            value.url = uri
        }
        return value
    }

    mutating func fillWindowTitle(from windows: [SCWindow], for app: NSRunningApplication?, display: SCDisplay) {
        let visible = windows.filter {
            $0.windowLayer == 0 && $0.isOnScreen && $0.frame.width > 36 && $0.frame.height > 36 &&
                $0.frame.intersects(display.frame) &&
                $0.owningApplication?.processID != ProcessInfo.processInfo.processIdentifier
        }
        let matching = visible.filter { $0.owningApplication?.processID == app?.processIdentifier }
        if let window = matching.first, !appName.isEmpty {
            // A different display may show another document from the same running app.
            if !title.isEmpty && !matching.contains(where: { $0.title == title }) &&
                windows.contains(where: { $0.owningApplication?.processID == app?.processIdentifier &&
                    $0.title == title && !$0.frame.intersects(display.frame) }) {
                title = ""
                url = ""
            }
            if title.isEmpty { title = window.title ?? "" }
            return
        }

        if visible.isEmpty && !appName.isEmpty {
            title = ""
            url = ""
            return
        }

        // With the library hidden, Shiju itself can still be frontmost. Only attach
        // metadata if a single normal application window is identifiable on the display.
        self = CaptureOrigin.capture(nil)
        if visible.count == 1, let window = visible.first, let owner = window.owningApplication {
            appName = owner.applicationName
            bundleID = owner.bundleIdentifier
            title = window.title ?? ""
        }
    }

    func apply(to clip: inout Clip) {
        if !appName.isEmpty {
            clip.source = appName
            clip.originApp = appName
            clip.originBundleID = bundleID
            clip.originTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
            clip.originUrl = url
            clip.sourceType = Clip.kind(appName, url: url)
        } else if isScreen {
            clip.source = "屏幕摘录"
            clip.sourceType = "screen"
        } else if clip.source != "屏幕摘录" {
            clip.sourceType = "image"
        }
    }

    // URLs are untrusted even after saving. Never dispatch arbitrary protocols or file paths.
    static func allowedURL(_ value: String) -> URL? {
        guard !value.isEmpty, value.utf8.count <= 8192,
              !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              var parts = URLComponents(string: value), let scheme = parts.scheme?.lowercased(),
              let host = parts.host?.lowercased(), !host.isEmpty,
              parts.user == nil, parts.password == nil else { return nil }
        switch scheme {
        case "http", "https":
            let secrets: Set<String> = ["token", "session", "session_id", "key", "api_key", "auth",
                                        "code", "signature", "secret", "password", "jwt", "ticket", "sig"]
            if let params = parts.queryItems {
                let keep = params.filter { pair in
                    let key = pair.name.lowercased()
                    return !secrets.contains(key) && !key.contains("token") && !key.hasPrefix("x-amz-")
                }
                if keep.count != params.count { parts.queryItems = keep.isEmpty ? nil : keep }
            }
            if let fragment = parts.fragment?.lowercased(),
               fragment.contains("token=") || fragment.contains("code=") { parts.fragment = nil }
        case "obsidian":
            guard host == "open", parts.path.isEmpty,
                  let fields = parts.queryItems, !fields.isEmpty,
                  fields.allSatisfy({ ["vault", "file"].contains($0.name) }) else { return nil }
        case "codex":
            guard host == "threads", parts.query == nil, parts.fragment == nil,
                  parts.path.range(of: #"^/[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil else { return nil }
        default:
            return nil
        }
        return parts.url
    }

    /// Called only for a deliberate source click. Prefer a direct link, then a matching window.
    static func open(_ clip: Clip) -> Bool {
        if let url = allowedURL(clip.originUrl), NSWorkspace.shared.open(url) { return true }
        guard clip.sourceType != "image" else { return false }
        let name = clip.originApp.isEmpty ? clip.source : clip.originApp
        let workspace = NSWorkspace.shared
        let running = workspace.runningApplications.first { app in
            guard app.processIdentifier != ProcessInfo.processInfo.processIdentifier,
                  app.activationPolicy == .regular else { return false }
            if !clip.originBundleID.isEmpty { return app.bundleIdentifier == clip.originBundleID }
            return !name.isEmpty && app.localizedName == name
        }
        if let app = running {
            let active = app.activate(options: [])
            if AXIsProcessTrusted() && !clip.originTitle.isEmpty {
                let deadline = ProcessInfo.processInfo.systemUptime + 0.15
                let root = AXUIElementCreateApplication(app.processIdentifier)
                if let windows = attribute(root, kAXWindowsAttribute, deadline) as? [AXUIElement] {
                    for window in windows.prefix(32) {
                        if attribute(window, kAXTitleAttribute, deadline) as? String == clip.originTitle {
                            AXUIElementSetMessagingTimeout(window, 0.06)
                            if AXUIElementPerformAction(window, kAXRaiseAction as CFString) == .success { return true }
                            break
                        }
                    }
                }
            }
            return active
        }
        guard !clip.originBundleID.isEmpty, clip.originBundleID != Bundle.main.bundleIdentifier,
              let app = workspace.urlForApplication(withBundleIdentifier: clip.originBundleID),
              app.pathExtension.lowercased() == "app" else { return false }
        workspace.openApplication(at: app, configuration: .init()) { _, _ in }
        return true
    }

    private static func attribute(_ element: AXUIElement, _ key: String, _ deadline: TimeInterval) -> CFTypeRef? {
        let remaining = deadline - ProcessInfo.processInfo.systemUptime
        guard remaining > 0.001 else { return nil }
        AXUIElementSetMessagingTimeout(element, Float(min(remaining, 0.04)))
        var raw: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, key as CFString, &raw) == .success else { return nil }
        return raw
    }

    private static func element(_ root: AXUIElement, _ key: String, _ deadline: TimeInterval) -> AXUIElement? {
        guard let raw = attribute(root, key, deadline), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        return (raw as! AXUIElement)
    }

    private static func document(_ element: AXUIElement, _ deadline: TimeInterval) -> String? {
        for key in [kAXDocumentAttribute, "AXURL"] {
            guard let value = attribute(element, key, deadline) else { continue }
            let uri = (value as? URL)?.absoluteString ?? value as? String ?? ""
            if let safe = allowedURL(uri) { return safe.absoluteString }
        }
        return nil
    }

    private static func webDocument(_ window: AXUIElement, _ deadline: TimeInterval) -> String? {
        var queue = [window]
        var index = 0
        while index < queue.count && index < 56 && ProcessInfo.processInfo.systemUptime < deadline {
            let node = queue[index]
            index += 1
            guard let children = attribute(node, kAXChildrenAttribute, deadline) as? [AXUIElement] else { continue }
            for child in children.prefix(32) {
                guard let role = attribute(child, kAXRoleAttribute, deadline) as? String else { continue }
                if role == "AXWebArea" { return document(child, deadline) }
                if ["AXGroup", "AXSplitGroup", "AXScrollArea", "AXTabGroup"].contains(role), queue.count < 56 {
                    queue.append(child)
                }
            }
        }
        return nil
    }
}
