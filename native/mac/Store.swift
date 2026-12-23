import Foundation
import Combine
import Darwin

struct Clip: Codable, Identifiable, Equatable {
    let id: UUID
    var text: String
    var source: String
    var context: String
    var note: String
    var form: String?
    var topic: String?
    let date: Date
    var sourceType: String
    var originApp: String
    var originTitle: String
    var originUrl: String
    var originBundleID: String
    // Retain the 0.2 archive field unchanged when editing a clip.
    let favorite: Bool

    init(text: String, source: String, context: String = "", note: String = "",
         sourceType: String = "", originApp: String = "", originTitle: String = "",
         originUrl: String = "", originBundleID: String = "") {
        id = UUID()
        self.text = text
        self.source = source
        self.context = context
        self.note = note
        date = Date()
        favorite = false
        self.originApp = originApp
        self.originTitle = originTitle
        self.originUrl = originUrl
        self.originBundleID = originBundleID
        self.sourceType = sourceType.isEmpty ? Self.kind(originApp.isEmpty ? source : originApp, url: originUrl) : sourceType
    }

    // Missing optional fields are resolved in memory. Opening an older library never rewrites it.
    init(from decoder: Decoder) throws {
        let items = try decoder.container(keyedBy: CodingKeys.self)
        id = try items.decode(UUID.self, forKey: .id)
        date = try items.decode(Date.self, forKey: .date)
        text = try items.decode(String.self, forKey: .text)
        source = try items.decode(String.self, forKey: .source)
        context = try items.decodeIfPresent(String.self, forKey: .context) ?? ""
        note = try items.decodeIfPresent(String.self, forKey: .note) ?? ""
        form = try items.decodeIfPresent(String.self,forKey:.form)
        topic = try items.decodeIfPresent(String.self,forKey:.topic)
        favorite = try items.decodeIfPresent(Bool.self, forKey: .favorite) ?? false
        originApp = try items.decodeIfPresent(String.self, forKey: .originApp) ?? ""
        originTitle = try items.decodeIfPresent(String.self, forKey: .originTitle) ?? ""
        originUrl = try items.decodeIfPresent(String.self, forKey: .originUrl) ?? ""
        originBundleID = try items.decodeIfPresent(String.self, forKey: .originBundleID) ?? ""
        let category = try items.decodeIfPresent(String.self, forKey: .sourceType) ?? ""
        sourceType = category.isEmpty ? Self.kind(originApp.isEmpty ? source : originApp, url: originUrl) : category
    }

    static func kind(_ app: String, url: String = "") -> String {
        let label = app.lowercased()
        let host = URLComponents(string: url)?.host?.lowercased() ?? ""
        if ["chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com", "chat.deepseek.com"].contains(host)
            || ["chatgpt", "claude", "deepseek", "gemini", "豆包", "kimi", "通义千问"].contains(label) { return "ai" }
        if !host.isEmpty && ["http","https"].contains(URLComponents(string:url)?.scheme?.lowercased() ?? "")
            || ["safari","safari technology preview","google chrome","google chrome canary","firefox","arc","microsoft edge","chrome","brave browser","vivaldi","opera","网页阅读","浏览器"].contains(label)
            || label.hasPrefix("https://") || label.hasPrefix("http://") { return "web" }
        if label == "拾句练习" || label == "noeflare 练习" || ["png","jpg","jpeg","heic","heif","tiff","webp","bmp","gif"].contains((label as NSString).pathExtension) {
            return "image"
        }
        return "screen"
    }

    fileprivate func matches(_ other: Clip) -> Bool {
        guard text == other.text, source == other.source, context == other.context else { return false }
        if !originUrl.isEmpty && !other.originUrl.isEmpty { return originUrl == other.originUrl }
        if !originTitle.isEmpty && !other.originTitle.isEmpty { return originTitle == other.originTitle }
        return true
    }
}

private struct StoreFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

final class ClipStore: ObservableObject {
    @Published private(set) var clips: [Clip] = []
    private(set) var loadError: String?
    let folder: URL
    private var file: URL { folder.appendingPathComponent("clips.json") }
    private let mutex = NSRecursiveLock()

    init(folder: URL? = nil) {
        self.folder = folder ?? URL.applicationSupportDirectory
            .appendingPathComponent("ShijuLocal", isDirectory: true)
        do {
            clips = try read()
        } catch {
            loadError = error.localizedDescription
        }
    }

    @discardableResult
    func insert(_ clip: Clip) throws -> Bool {
        try change { current in
            if current.contains(where: { $0.matches(clip) }) { return false }
            guard !current.contains(where: { $0.id == clip.id }) else {
                throw StoreFailure("这条摘录的编号已经存在。")
            }
            try Self.validate(clip)
            let index = current.firstIndex { $0.date <= clip.date } ?? current.endIndex
            current.insert(clip, at: index)
            return true
        }
    }

    func update(_ clip: Clip) throws {
        _ = try change { current in
            let index = try editableIndex(clip.id, in: current)
            try Self.validate(clip)
            guard !current.contains(where: { $0.id != clip.id && $0.matches(clip) }) else {
                throw StoreFailure("已有相同原文、来源和语境的摘录。")
            }
            current[index] = clip
            return true
        }
    }

    func remove(_ id: UUID) throws {
        _ = try change { current in
            let index = try editableIndex(id, in: current)
            current.remove(at: index)
            return true
        }
    }

    private static func validate(_ clip: Clip) throws {
        guard !clip.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw StoreFailure("摘录不能为空。")
        }
    }

    private func editableIndex(_ id: UUID, in current: [Clip]) throws -> Int {
        guard let index = current.firstIndex(where: { $0.id == id }),
              current[index] == clips.first(where: { $0.id == id }) else {
            throw StoreFailure("摘录已被修改或移除，请重新打开 NoefLare 再试。")
        }
        return index
    }

    private func read() throws -> [Clip] {
        do {
            // Distinguish a fresh collection from unreadable or malformed data.
            let attributes: [FileAttributeKey: Any]
            do {
                attributes = try FileManager.default.attributesOfItem(atPath: file.path)
            } catch CocoaError.fileReadNoSuchFile where clips.isEmpty {
                return []
            }
            guard attributes[.type] as? FileAttributeType == .typeRegular else {
                throw StoreFailure("收藏路径不是普通文件。")
            }
            let items = try JSONDecoder().decode([Clip].self, from: Data(contentsOf: file))
            guard Set(items.map(\.id)).count == items.count else {
                throw StoreFailure("收藏编号重复。")
            }
            return items.sorted { $0.date > $1.date }
        } catch {
            throw StoreFailure("无法读取收藏，已暂停写入。请备份并检查 \(file.path) 后重新打开 NoefLare。")
        }
    }

    private func change(_ edit: (inout [Clip]) throws -> Bool) throws -> Bool {
        mutex.lock()
        defer { mutex.unlock() }
        if let loadError { throw StoreFailure(loadError) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let changed: Bool
        var current: [Clip]
        do {
            // Lock the directory, since an atomic replacement changes the JSON inode.
            let fd = Darwin.open(folder.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
            guard fd >= 0 else { throw StoreFailure("无法打开收藏目录。") }
            defer { Darwin.close(fd) }
            guard flock(fd, LOCK_EX) == 0 else { throw StoreFailure("无法锁定收藏目录。") }
            do {
                current = try read()
            } catch {
                loadError = error.localizedDescription
                throw error
            }
            changed = try edit(&current)
            if changed {
                try JSONEncoder().encode(current).write(to: file, options: .atomic)
            }
        }
        if clips != current { clips = current }
        return changed
    }

    @discardableResult
    func export(_ clips: [Clip], to folder: URL) throws -> URL {
        guard !clips.isEmpty else { throw StoreFailure("没有可导出的摘录。") }
        guard folder.isFileURL else { throw StoreFailure("请选择本地文件夹。") }
        let time = DateFormatter()
        time.locale = Locale(identifier: "en_US_POSIX")
        time.timeZone = .current
        time.dateFormat = "yyyy-MM-dd HH:mm:ss"
        var markdown = "# NoefLare\n"
        for (i, item) in clips.enumerated() {
            markdown += "\n## 摘录 \(i + 1)\n\n"
            let date = time.string(from: item.date)
            let source = item.source.trimmingCharacters(in: .whitespacesAndNewlines)
            if source.isEmpty {
                markdown += "时间　\(date)\n"
            } else if source.contains(where: \.isNewline) || Self.needsFence(source) {
                markdown += "时间　\(date)\n\n来源\n\n" + Self.fenced(item.source) + "\n"
            } else {
                markdown += "来源　\(source)　·　时间　\(date)\n"
            }
            if !item.originTitle.isEmpty && item.originTitle != source {
                markdown += "\n窗口　" + (Self.needsFence(item.originTitle) || item.originTitle.contains(where: \.isNewline)
                    ? "\n\n" + Self.fenced(item.originTitle) : item.originTitle) + "\n"
            }
            if !item.originUrl.isEmpty {
                markdown += "\n出处\n\n" + Self.fenced(item.originUrl) + "\n"
            }
            for (title, value) in [("原文", item.text), ("语境", item.context), ("备注", item.note)] {
                guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                markdown += "\n**\(title)**\n\n" + Self.quoted(value) + "\n"
            }
        }
        time.dateFormat = "yyyyMMdd-HHmmss"
        let timestamp = time.string(from: Date())
        let token = UUID().uuidString
        let target = folder.appendingPathComponent("NoefLare-\(timestamp)-\(token.prefix(8)).md")
        let temporary = folder.appendingPathComponent(".shiju-\(token).tmp")
        try Data(markdown.utf8).write(to: temporary, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: temporary) }
        // Publish the finished note in one step, never replacing an existing file.
        guard renamex_np(temporary.path, target.path, UInt32(RENAME_EXCL)) == 0 else {
            throw StoreFailure("无法创建 Markdown 文件，请检查目录权限或更换目录。")
        }
        return target
    }

    // Keep potentially active Markdown, HTML, embeds and URLs inert in Obsidian.
    private static func needsFence(_ value: String) -> Bool {
        let syntax = #"[\\\[\]<>`*_~$#@^{}|]|%%|==|//|[a-zA-Z][a-zA-Z0-9+.\-]{0,20}:\S|\.\p{L}{2,}"#
        return value.range(of: syntax, options: .regularExpression) != nil
    }

    private static func quoted(_ value: String) -> String {
        if needsFence(value) { return fenced(value) }
        return value.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            .map { $0.isEmpty ? ">" : "> " + $0 }
            .joined(separator: "\n")
    }

    private static func fenced(_ value: String) -> String {
        var length = 3
        var run = 0
        for byte in value.utf8 {
            run = byte == 96 ? run + 1 : 0
            length = max(length, run + 1)
        }
        let fence = String(repeating: "`", count: length)
        return "\(fence)text\n\(value)\n\(fence)"
    }
}
