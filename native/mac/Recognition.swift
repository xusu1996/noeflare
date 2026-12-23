import CoreGraphics
import Foundation
import Vision

/// Character 下标和 boxes 下标一一对应。坐标系为输入图像左上角起算的像素。
struct PickSentence {
    let text: String
    let boxes: [CGRect]
}

enum Reader {
    static func recognize(_ image: CGImage) throws -> [PickSentence] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = true
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])

        let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        func pixels(_ rect: CGRect) -> CGRect {
            CGRect(x: rect.minX * bounds.width, y: (1 - rect.maxY) * bounds.height,
                   width: rect.width * bounds.width, height: rect.height * bounds.height)
                .intersection(bounds)
        }
        var lines: [Line] = []
        for observation in request.results ?? [] {
            guard let candidate = observation.topCandidates(1).first else { continue }
            let frame = pixels(observation.boundingBox)
            let source = candidate.string
            guard !frame.isEmpty, let first = source.firstIndex(where: { !$0.isWhitespace }),
                  let last = source.lastIndex(where: { !$0.isWhitespace }) else { continue }
            let range = first...last
            let chars = Array(source[range])
            let raw = source[range].indices.map { i -> CGRect? in
                guard let box = try? candidate.boundingBox(for: i..<source.index(after: i)) else { return nil }
                let rect = pixels(box.boundingBox).intersection(frame)
                return rect.isEmpty ? nil : rect
            }
            lines.append(Line(frame: frame, chars: chars, boxes: positions(chars, raw, frame)))
        }
        return assemble(lines)
    }

    /// 粘贴的文本保留硬换行。只有 OCR 输入有足够的空间信息可判断软换行。
    static func sentences(_ text: String) -> [String] {
        let chars = Array(text)
        return ranges(chars).map { String(chars[$0]) }
    }

    // Vision 在 accurate 模式下有时对整个单词返回同一框，空格的框也可能为零。
    // 仅用可靠的相邻框作锚点，其他区间按字形宽度分摊，保证每个字均可命中。
    static func positions(_ chars: [Character], _ raw: [CGRect?], _ frame: CGRect) -> [CGRect] {
        guard !chars.isEmpty else { return [] }
        func width(_ char: Character) -> CGFloat {
            if char.isWhitespace { return 0.32 }
            if !char.isASCII { return 1 }
            if "ilI.,!':;|".contains(char) { return 0.26 }
            if "mwMW@".contains(char) { return 0.85 }
            return char.isUppercase ? 0.67 : 0.55
        }
        var result: [CGRect] = []
        var start = 0
        var left = frame.minX
        for end in 1...chars.count {
            let right: CGFloat
            if end == chars.count {
                right = frame.maxX
            } else {
                guard let a = raw[end - 1], let b = raw[end],
                      a.maxX - b.minX < min(a.width, b.width) * 0.5 else { continue }
                right = (a.maxX + b.minX) / 2
                guard right > left, right < frame.maxX else { continue }
            }
            let scale = (right - left) / chars[start..<end].reduce(CGFloat.zero) { $0 + width($1) }
            var x = left
            for i in start..<end {
                let next = i == end - 1 ? right : x + width(chars[i]) * scale
                result.append(CGRect(x: x, y: frame.minY, width: next - x, height: frame.height))
                x = next
            }
            start = end
            left = right
        }
        return result
    }

    struct Line {
        let frame: CGRect
        let chars: [Character]
        let boxes: [CGRect]
    }

    private static let newItem = try! NSRegularExpression(
        pattern: #"^(?:[•●○▪◦◆▶▸‣①-⑳]|[-+*]\s|[（(]?[0-9一二三四五六七八九十]{1,4}(?:[)）、]|[.．](?!\d))|[\p{L}\p{N}_-]{1,12}[：:](?!//))"#
    )

    private static func continues(_ first: Line, _ next: Line) -> Bool {
        let a = first.frame, b = next.frame
        let h = (a.height + b.height) / 2
        let dy = b.midY - a.midY
        // 逐词排成卡片时，字距和行距都会变大。只对足够长且有明确句尾的卡片放宽行距。
        let tiled = a.width > h * 20 && a.width > CGFloat(first.chars.count) * h * 1.25 &&
            b.width > h * 8 && next.chars.last.map { terminals.contains($0) } == true
        guard abs(a.minX - b.minX) < h * 0.55,
              min(a.height, b.height) >= max(a.height, b.height) * 0.7,
              dy >= h * 0.72, dy <= h * (tiled ? 2.15 : 1.55),
              let end = first.chars.lastIndex(where: { !closers.contains($0) }),
              let tail = first.chars.last, let head = next.chars.first,
              String([tail, head]).count == 2 else { return false }
        let last = first.chars[end]
        guard !"。！？?!…⋯:：".contains(last),
              a.width >= h * 8 || "，,、；;".contains(last) else { return false }
        if last == "." && !isAbbreviation(first.chars, end) { return false }
        let prefix = String(next.chars.prefix(20))
        return newItem.firstMatch(in: prefix, range: NSRange(prefix.startIndex..., in: prefix)) == nil
    }

    static func assemble(_ lines: [Line]) -> [PickSentence] {
        // 按纵向找前驱，避免左右栏在同一高度交错出现时，切断同栏内的句子。
        let ordered = lines.indices.sorted { lines[$0].frame.midY < lines[$1].frame.midY }
        var successor: [Int: Int] = [:]
        var joined: Set<Int> = []
        for (position, index) in ordered.enumerated() {
            let line = lines[index]
            for prev in ordered[..<position].reversed() {
                let prior = lines[prev]
                if line.frame.midY - prior.frame.midY > line.frame.height * 2.65 { break }
                guard successor[prev] == nil, continues(prior, line) else { continue }
                successor[prev] = index
                joined.insert(index)
                break
            }
        }
        var output: [PickSentence] = []
        for index in lines.indices where !joined.contains(index) {
            var chars = lines[index].chars
            var boxes = lines[index].boxes
            var current = index
            while let i = successor[current] {
                let next = lines[i]
                if let a = chars.last, let b = next.chars.first,
                   a.isASCII, b.isASCII, a.isLetter || a.isNumber || ",;".contains(a),
                   b.isLetter || b.isNumber, var box = boxes.popLast() {
                    // 英文软换行需要空格。给它分配行尾的一小段，避免跨行生成大矩形。
                    let tail = box.width * 0.15
                    box.size.width -= tail
                    boxes.append(box)
                    boxes.append(CGRect(x: box.maxX, y: box.minY, width: tail, height: box.height))
                    chars.append(" ")
                }
                chars += next.chars
                boxes += next.boxes
                current = i
            }
            for range in ranges(chars) {
                output.append(PickSentence(text: String(chars[range]), boxes: Array(boxes[range])))
            }
        }
        return output
    }

    private static let closers = "”’」』）》】〉〕〗)\"']}"
    private static let terminals = "。！？.!?…⋯"
    private static let abbreviations: Set<String> = [
        "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e", "no", "fig", "inc", "co", "ltd"
    ]

    private static func isAbbreviation(_ chars: [Character], _ i: Int) -> Bool {
        let scan = chars[max(0, i-14)..<i].reversed().prefix { $0.isASCII && ($0.isLetter || $0 == ".") }
        let stem = String(scan.reversed())
        if abbreviations.contains(stem.lowercased()) { return true }
        let pieces = stem.split(separator: ".", omittingEmptySubsequences: false)
        return (pieces.count > 1 || stem.first?.isUppercase == true) && pieces.allSatisfy { $0.count == 1 }
    }

    private static func endsSentence(_ chars: [Character], _ i: Int, _ start: Int) -> Bool {
        let mark = chars[i]
        guard terminals.contains(mark) else { return false }
        guard i + 1 < chars.count else { return true }
        let next = chars[i + 1]
        if mark == "." {
            if next.isASCII && (next.isLetter || next.isNumber || next == "_") { return false }
            if isAbbreviation(chars, i) { return false }
            let prefix = chars[start..<i]
            if !prefix.isEmpty && prefix.count <= 4 && prefix.allSatisfy(\.isNumber) && next.isWhitespace { return false }
        } else if (mark == "?" || mark == "!") && (next.isLetter || next.isNumber || "_%=&/".contains(next)) {
            let token = String(chars[max(start, i-256)..<i].reversed().prefix {
                !$0.isWhitespace && !"，。！？、；".contains($0) && !closers.contains($0)
            }.reversed())
            if token.contains("://") || (token.contains(".") && !token.hasSuffix(".")) { return false }
        }
        return true
    }

    private static func ranges(_ chars: [Character]) -> [Range<Int>] {
        var result: [Range<Int>] = []
        var i = 0
        while i < chars.count {
            while i < chars.count && chars[i].isWhitespace { i += 1 }
            let start = i
            while i < chars.count && !chars[i].isNewline {
                if endsSentence(chars, i, start) {
                    i += 1
                    while i < chars.count && (terminals.contains(chars[i]) || closers.contains(chars[i])) {
                        let c = chars[i]
                        // ASCII 引号左右相同。紧跟上一句的开引号留给下一句。
                        if (c == "\"" || c == "'"), i + 1 < chars.count, !chars[i + 1].isWhitespace,
                           !chars[start..<i].contains(c) { break }
                        i += 1
                    }
                    break
                }
                i += 1
            }
            var end = i
            while end > start && chars[end-1].isWhitespace { end -= 1 }
            if end > start { result.append(start..<end) }
        }
        return result
    }
}
