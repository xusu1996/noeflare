import SwiftUI
import AppKit
import NaturalLanguage

private enum PaperInk {
    static let ink = Color(red: 33/255, green: 33/255, blue: 31/255)
    static let point = Color(red: 162/255, green: 63/255, blue: 43/255)
    static let paper = Color(red: 250/255, green: 249/255, blue: 246/255)
    static let card = Color(red: 244/255, green: 240/255, blue: 234/255)
    static let line = Color(red: 228/255, green: 226/255, blue: 220/255)
    static let muted = Color(red: 112/255, green: 111/255, blue: 103/255)
    static let note = Color(red: 117/255, green: 83/255, blue: 54/255)
}

struct PickUnit: Identifiable {
    var id: Int { range.lowerBound }
    let text: String
    let range: Range<Int>
}

enum SelectionRules {
    static let dictionary = ["大爆炸","一个","拾句","语境","取舍","原位","截图","接入","跨会话","个人表达","表达能力","人工智能","文字审美","掌握","语言能力","写作","重新","判断力","收藏夹","输入法","收件箱","快捷键","这句话","那句话","独立","打动","留下","自己的","变成","Mac 版","AI Native","AI native","DeepSeek","Obsidian"]
    static func units(_ text: String, chars: Bool) -> [PickUnit] {
        let letters = Array(text)
        var boundaries: [Int:Int] = [:]
        if !chars {
            let nl = NLTokenizer(unit: .word)
            nl.string = text
            nl.setLanguage(.simplifiedChinese)
            nl.enumerateTokens(in: text.startIndex..<text.endIndex) { range, _ in
                let start = text.distance(from: text.startIndex, to: range.lowerBound)
                boundaries[start] = start + text[range].count
                return true
            }
            let regex = try? NSRegularExpression(pattern: #"(?i)https?://[^\s，。！？；、）「」【】]+|[A-Za-z0-9]+(?:[._/\-][A-Za-z0-9]+)*"#)
            for m in regex?.matches(in: text, range: NSRange(text.startIndex..., in: text)) ?? [] {
                if let r = Range(m.range, in:text) {
                    boundaries[text.distance(from:text.startIndex,to:r.lowerBound)] = text.distance(from:text.startIndex,to:r.upperBound)
                }
            }
        }
        var i = 0
        var list = [PickUnit]()
        let terms = dictionary.map(Array.init)
        func match(_ index:Int) -> Int? {
            guard !chars else {return nil}
            return terms.first(where: {letters[index...].starts(with:$0)})?.count
        }
        while i < letters.count {
            if letters[i].isWhitespace { i += 1; continue }
            var end = min(letters.count, max(i+1,boundaries[i] ?? i+1))
            if let size = match(i) {end=i+size}
            else if end>i+1, let cut = (i+1..<end).first(where:{match($0) != nil}) {end=cut}
            list.append(PickUnit(text: String(letters[i..<end]),range:i..<end))
            i=end
        }
        return list
    }
    static func selected(_ s:String, _ mask:Set<Int>) -> String {
        let c=Array(s)
        var out="",last = -1
        for i in c.indices where mask.contains(i) && !c[i].isWhitespace {
            if last >= 0 && i > last+1 {
                let between=c[last+1..<i]
                out += between.allSatisfy(\.isWhitespace) ? String(between) : " […] "
            }
            out.append(c[i]);last=i
        }
        return out
    }
    static func compose(_ sentences:[String],_ indices:Set<Int>) -> String {
        var last = -1
        var text = ""
        for i in sentences.indices where indices.contains(i) {
            if last >= 0 {text += i > last+1 ? " […] " : "\n"}
            text += sentences[i];last=i
        }
        return text
    }
}

private struct WrapWords: Layout {
    func position(_ width: CGFloat, _ items:Subviews) -> ([CGPoint],CGFloat) {
        var x:CGFloat=0,y:CGFloat=0,line:CGFloat=0,points=[CGPoint]()
        for view in items {
            let size=view.sizeThatFits(ProposedViewSize(width:width,height:nil))
            if x>0 && x+size.width>width+0.1 {x=0;y+=line+7;line=0}
            points.append(CGPoint(x:x,y:y));x+=size.width+7;line=max(line,size.height)
        }
        return (points,y+line)
    }
    func sizeThatFits(proposal:ProposedViewSize,subviews:Subviews,cache:inout ())->CGSize {
        let w=proposal.width ?? 465
        return CGSize(width:w,height:position(w,subviews).1)
    }
    func placeSubviews(in bounds:CGRect,proposal:ProposedViewSize,subviews:Subviews,cache:inout ()){
        for (item,point) in zip(subviews,position(bounds.width,subviews).0) {
            let size=item.sizeThatFits(.init(width:bounds.width,height:nil))
            item.place(at:CGPoint(x:bounds.minX+point.x,y:bounds.minY+point.y),anchor:.topLeading,proposal:.init(size))
        }
    }
}
private struct FrameKey: PreferenceKey {
    static var defaultValue:[Int:CGRect]=[:]
    static func reduce(value:inout [Int:CGRect],nextValue:()->[Int:CGRect]){value.merge(nextValue(),uniquingKeysWith:{_,new in new})}
}
struct WordPicker: View {
    let sentence:String
    let initial:Range<Int>?
    let source:String
    let keepsContext:Bool
    let submit:(String, String)->String?
    let close:()->Void
    @State private var mask=Set<Int>()
    @State private var chars=false
    @State private var words=[PickUnit]()
    @State private var frames=[Int:CGRect]()
    @State private var anchor:Int?
    @State private var previous=Set<Int>()
    @State private var err=""
    @State private var note=""
    @State private var hover:Int?
    @FocusState private var composing:Bool
    private var chosen:String {SelectionRules.selected(sentence,mask)}
    private func wordLabel(_ unit: PickUnit, partial: Bool) -> Text {
        guard partial else { return Text(verbatim: unit.text) }
        var marked = AttributedString()
        for (offset, letter) in unit.text.enumerated() {
            var glyph = AttributedString(String(letter))
            glyph.foregroundColor = mask.contains(unit.range.lowerBound + offset) ? PaperInk.point : PaperInk.muted
            if mask.contains(unit.range.lowerBound + offset) { glyph.underlineStyle = .single }
            marked.append(glyph)
        }
        return Text(marked)
    }
    private var wordGrid:some View {
            ScrollView {
                WrapWords {
                    ForEach(words) { unit in
                        let on=unit.range.allSatisfy{mask.contains($0)}
                        let part=unit.range.contains{mask.contains($0)}
                        wordLabel(unit, partial: part && !on)
                            .font(.system(size:14,weight:.medium))
                            .lineLimit(2).truncationMode(.middle)
                            .padding(.horizontal,10).padding(.vertical,6)
                            .foregroundStyle(on || part ? PaperInk.point : PaperInk.ink)
                            .background(on ? PaperInk.point.opacity(0.11) :
                                        (part ? PaperInk.point.opacity(0.05) : Color.white), in: Capsule())
                            .overlay(Capsule().strokeBorder(on || part ? PaperInk.point.opacity(0.3) :
                                        (hover == unit.id ? PaperInk.muted : PaperInk.line)))
                            .onHover { over in
                                if over { hover = unit.id }
                                else if hover == unit.id { hover = nil }
                            }
                            .background(GeometryReader{ geo in Color.clear.preference(key:FrameKey.self,value:[unit.id:geo.frame(in:.named("flow"))]) })
                            .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                            .accessibilityAction {
                                if on { mask.subtract(unit.range) } else { mask.formUnion(unit.range) }
                                err = ""
                            }
                    }
                }
                .coordinateSpace(name:"flow")
                .onPreferenceChange(FrameKey.self){frames=$0}
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance:0,coordinateSpace:.named("flow")).onChanged{p in
                    guard let hit=words.first(where:{frames[$0.id]?.contains(p.location)==true}) else{return}
                    if anchor==nil {anchor=hit.id; previous=mask}
                    guard let a=anchor,let start=words.first(where:{$0.id==a}) else{return}
                    let r=min(a,hit.id)..<max(start.range.upperBound,hit.range.upperBound)
                    mask=previous
                    if start.range.allSatisfy({previous.contains($0)}) {mask.subtract(r)} else {mask.formUnion(r)}
                    err=""
                }.onEnded{_ in anchor=nil})
                .frame(maxWidth:.infinity,alignment:.leading)
            }
    }
    private func commit() {
        guard !chosen.isEmpty else { return }
        if let error = submit(chosen, note.trimmingCharacters(in: .whitespacesAndNewlines)) { err = error }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                HStack(alignment: .lastTextBaseline, spacing: 2) {
                    Text("NoefLare").font(.system(size: 15, weight: .semibold))
                    Circle().fill(PaperInk.point).frame(width: 4.5, height: 4.5)
                }
                Text("大爆炸取词").font(.system(size: 12, weight: .medium))
                    .foregroundStyle(PaperInk.point).padding(.horizontal, 7).frame(height: 22)
                    .background(PaperInk.point.opacity(0.11), in: RoundedRectangle(cornerRadius: 5))
                Spacer(minLength: 2)
                Picker("粒度", selection: $chars) {
                    Text("按词").tag(false)
                    Text("按字").tag(true)
                }.labelsHidden().pickerStyle(.segmented).frame(width: 106)
                Button("关闭 Esc", action: close)
                    .keyboardShortcut(.cancelAction).buttonStyle(.plain).foregroundStyle(PaperInk.muted)
            }
            PaperInk.line.frame(height: 1)
            wordGrid.frame(minHeight: 46)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(keepsContext ? "已选内容 · 摘取片段时保留原句" : "已选内容 · 仅保存所选文字")
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    Button("清空") { mask = []; err = "" }.buttonStyle(.plain).disabled(chosen.isEmpty)
                }
                .foregroundStyle(PaperInk.muted).font(.system(size: 12))
                Text(chosen.isEmpty ? "点选或划过词块，按字可以微调" : chosen)
                    .font(.system(size: 15, weight: .medium)).lineLimit(3).lineSpacing(3)
                    .foregroundStyle(chosen.isEmpty ? PaperInk.muted : PaperInk.ink)
                    .frame(maxWidth: .infinity, minHeight: 22, alignment: .leading)
                    .help(chosen)
            }
            .padding(.vertical, 9).padding(.horizontal, 12)
            .background(PaperInk.card, in: RoundedRectangle(cornerRadius: 10))
            HStack(spacing: 7) {
                Image(systemName: "pencil").font(.system(size: 14))
                TextField("顺手记一句备注或用途（选填）", text: $note)
                    .textFieldStyle(.plain).lineLimit(1).focused($composing)
                    .onSubmit(commit).onExitCommand(perform: close).accessibilityLabel("备注（选填）")
                    .onChange(of: note) { _, _ in err = "" }
            }
            .foregroundStyle(PaperInk.note).padding(.horizontal, 12).frame(height: 35)
            .background(PaperInk.note.opacity(0.075), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(composing ? PaperInk.note.opacity(0.35) : .clear))
            HStack(spacing: 14) {
                if err.isEmpty {
                    Text(source.isEmpty || source == "屏幕摘录" ? "燃料捕捉" : source)
                        .font(.system(size: 12)).lineLimit(1).truncationMode(.middle)
                        .foregroundStyle(PaperInk.muted)
                } else {
                    Text(err).foregroundStyle(PaperInk.point).font(.system(size: 12)).lineLimit(2).help(err)
                }
                Spacer(minLength: 0)
                Button("复制") { copyPlain(chosen); close() }
                    .buttonStyle(.plain).disabled(chosen.isEmpty).fixedSize()
                Button(action: commit) {
                    HStack(spacing: 6) {
                        Text("收入句库")
                        Image(systemName: "return").font(.system(size: 11))
                    }
                    .foregroundStyle(.white).font(.system(size: 13, weight: .medium))
                    .padding(.horizontal, 13).frame(height: 32)
                    .background(PaperInk.ink, in: RoundedRectangle(cornerRadius: 8))
                    .fixedSize()
                }.buttonStyle(.plain).keyboardShortcut(.defaultAction)
                    .disabled(chosen.isEmpty).opacity(chosen.isEmpty ? 0.46 : 1)
                    .accessibilityLabel("收入句库")
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(PaperInk.paper)
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(PaperInk.line))
        .foregroundStyle(PaperInk.ink).tint(PaperInk.point)
        .font(.system(size: 13)).preferredColorScheme(.light)
        .onAppear {
            words = SelectionRules.units(sentence, chars: false)
            if let range = initial {
                mask = Set(range)
                DispatchQueue.main.async { composing = true }
            }
        }
        .onChange(of: chars) { _, value in
            words = SelectionRules.units(sentence, chars: value)
            anchor = nil
            hover = nil
        }
    }
}

func copyPlain(_ value: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(value,forType:.string)
}
