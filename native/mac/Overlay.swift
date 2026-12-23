import SwiftUI
import AppKit

struct HitArea {
    let glyphs:[CGRect]
    let runs:[CGRect]
    let body:CGRect
    init(_ boxes:[CGRect], in frame:CGRect, size:CGSize) {
        let sx=frame.width/size.width,sy=frame.height/size.height
        glyphs=boxes.map{ CGRect(x:frame.minX+$0.minX*sx,y:frame.minY+$0.minY*sy,width:max(0.5,$0.width*sx),height:max(0.5,$0.height*sy)) }
        runs=Self.join(glyphs[...])
        body=runs.reduce(CGRect.null){$0.union($1)}
    }
    static func join(_ chars:ArraySlice<CGRect>)->[CGRect] {
        var runs=[CGRect]()
        for b in chars where !b.isEmpty {
            if let r=runs.last,abs(b.midY-r.midY)<max(r.height,b.height)*0.48 && b.minX < r.maxX + max(16,r.height*2.5) {
                runs[runs.count-1]=r.union(b)
            }else {runs.append(b)}
        }
        return runs
    }
    func score(at p:CGPoint)->CGFloat? {
        guard body.insetBy(dx:-4,dy:-3).contains(p) else{return nil}
        return runs.compactMap{ r->CGFloat? in
            guard r.insetBy(dx:-4,dy:-3).contains(p) else{return nil}
            return abs(p.y-r.midY) + (r.contains(p) ? 0 : 10)
        }.min()
    }
    func nearest(_ p:CGPoint)->Int {
        var best=CGFloat.infinity,found=0
        for (i,b) in glyphs.enumerated() {
            let distance=abs(p.x-b.midX) + 32*max(0,abs(p.y-b.midY)-b.height*0.45)
            if distance<best{found=i;best=distance}
        }
        return found
    }
}

final class KeyPanel:NSPanel {
    override var canBecomeKey:Bool {true}
    override var canBecomeMain:Bool {false}
}
private let accent = NSColor(srgbRed: 162/255, green: 63/255, blue: 43/255, alpha: 1)
private enum ScanMode: Int, CaseIterable {
    case many = 1, word, combine
    var title: String {
        switch self {
        case .many: return "连摘"
        case .word: return "拆词"
        case .combine: return "拼摘"
        }
    }
}

private final class ToolModel: ObservableObject {
    @Published var mode = ScanMode.many
    @Published var message = ""
    @Published var frameMode = false
    @Published var loading = true
    @Published var undoable = false
    @Published var count = 0
    private var pending: DispatchWorkItem?

    func show(_ text: String, persistent: Bool = false) {
        pending?.cancel()
        pending = nil
        message = text
        guard !persistent, !text.isEmpty else { return }
        let job = DispatchWorkItem { [weak self] in self?.message = "" }
        pending = job
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: job)
    }
}

// 提示可以短暂覆盖文字，但不拦截点选和拖选。
private struct ScanHint: View {
    @ObservedObject var model: ToolModel
    var body: some View {
        if !model.message.isEmpty {
            Text(model.message)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.white).lineLimit(1).truncationMode(.middle)
                .padding(.horizontal, 12).frame(height: 27)
                .background(Color(red: 33/255, green: 33/255, blue: 31/255).opacity(0.94), in: Capsule())
        }
    }
}
private final class PassiveHint: NSHostingView<ScanHint> {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

private struct ScanTools: View {
    @ObservedObject var model: ToolModel
    var send: (String) -> Void

    private func icon(_ symbol: String, _ label: String, _ op: String) -> some View {
        Button { send(op) } label: {
            Image(systemName: symbol).frame(width: 26, height: 28).contentShape(Rectangle())
        }
        .help(label).accessibilityLabel(label)
    }

    private var modes: some View {
        HStack(spacing: 2) {
            ForEach(ScanMode.allCases, id: \.rawValue) { mode in
                let selected = model.mode == mode
                Button { send(String(mode.rawValue)) } label: {
                    HStack(spacing: 5) {
                        Text(mode.title)
                        Text(String(mode.rawValue)).font(.system(size: 10, weight: .medium))
                            .foregroundStyle(.white.opacity(0.65))
                    }
                    .frame(width: 53, height: 28)
                    .background(selected ? Color(nsColor: accent) : .clear,
                                in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .contentShape(Rectangle())
                }
                .help(mode.title + "  " + String(mode.rawValue))
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }

    var body: some View {
        HStack(spacing: 4) {
            if model.frameMode {
                Text("拖动框选").foregroundStyle(.white.opacity(0.76)).padding(.horizontal, 6)
                Button("取消") { send("frame") }.foregroundStyle(Color.white).frame(width: 40)
            } else {
                modes.disabled(model.loading)
                Divider().frame(height: 16)
                if model.mode == .combine {
                    icon("doc.on.doc", "复制拼摘  ⌘C", "copy").disabled(model.count == 0)
                    Button { send("save") } label: {
                        Text("收下 \(model.count)").monospacedDigit().foregroundStyle(Color.white)
                            .frame(width: 60, height: 28).contentShape(Rectangle())
                    }
                    .help("收下拼摘  ↩").disabled(model.count == 0)
                }
                icon("arrow.uturn.backward", "撤回上一条  ⌘Z", "undo").disabled(!model.undoable)
                icon("viewfinder", "框选识别  R", "frame").disabled(model.loading)
                icon("arrow.up.arrow.down", "移动工具条  T", "move")
            }
            Divider().frame(height: 16)
            icon("xmark", "退出摘录  Esc", "exit")
        }
        .font(.system(size: 13, weight: .medium)).foregroundStyle(.white)
        .buttonStyle(.plain).preferredColorScheme(.dark)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(red: 33/255, green: 33/255, blue: 31/255).opacity(0.97),
                    in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(.white.opacity(0.16)))
    }
}

private final class HitCanvas:NSView {
    override var isFlipped:Bool {true}
    override var acceptsFirstResponder:Bool {true}
    override func acceptsFirstMouse(for event:NSEvent?)->Bool {true}
    weak var owner:ScanSession?
    private var tracking:NSTrackingArea?
    override func updateTrackingAreas(){
        if let t=tracking {removeTrackingArea(t)}
        let t=NSTrackingArea(rect:.zero,options:[.activeAlways,.mouseMoved,.inVisibleRect,.mouseEnteredAndExited,.enabledDuringMouseDrag],owner:self,userInfo:nil)
        tracking=t;addTrackingArea(t);super.updateTrackingAreas()
    }
    override func draw(_ dirtyRect:NSRect){ owner?.paint(dirtyRect) }
    override func mouseMoved(with event:NSEvent){owner?.moved(convert(event.locationInWindow,from:nil))}
    override func mouseDown(with event:NSEvent){owner?.down(convert(event.locationInWindow,from:nil),event.modifierFlags)}
    override func mouseDragged(with event:NSEvent){owner?.drag(convert(event.locationInWindow,from:nil))}
    override func mouseUp(with event:NSEvent){owner?.up(convert(event.locationInWindow,from:nil))}
    override func rightMouseDown(with event:NSEvent){owner?.word(at:convert(event.locationInWindow,from:nil))}
    override func keyDown(with event:NSEvent){owner?.key(event)}
    override func cancelOperation(_ sender:Any?){owner?.escape()}
}
final class ScanSession:NSObject,NSWindowDelegate {
    let panel:KeyPanel
    private let canvas=HitCanvas()
    private let model=ToolModel()
    private var tool:NSHostingView<ScanTools>!
    private var hint:PassiveHint!
    private var popup:KeyPanel?
    private let image:CGImage
    private let shot:NSImage
    private let source:String
    private let display:CGRect
    private let rawSize:CGSize
    private var areas=[HitArea]()
    private var phrases=[PickSentence]()
    private var focused:Int?
    private var anchor:(pt:CGPoint,row:Int,letter:Int,copy:Bool,annotate:Bool)?
    private var regionOrigin:CGPoint?
    private var marquee:CGRect?
    private var span:Range<Int>?
    private var top=false
    private var saved=[Int:UUID]()
    private var undoIDs=[UUID]()
    private var chosen=Set<Int>()
    private var ticket=0
    private var stopped=false
    private var armed=false
    private var appObserver:NSObjectProtocol?
    private var spaceObserver:NSObjectProtocol?
    var store:(Clip)throws->Bool
    var remove:(UUID)throws->Void
    var finish:(String?,UUID?)->Void
    init(image:CGImage,screen:NSScreen,full:Bool,source:String,store:@escaping(Clip)throws->Bool,
         remove:@escaping(UUID)throws->Void,finish:@escaping(String?,UUID?)->Void) {
        self.image=image;self.source=source;self.store=store;self.remove=remove;self.finish=finish
        rawSize=CGSize(width:image.width,height:image.height)
        shot=NSImage(cgImage:image,size:rawSize)
        let size=screen.frame.size
        if full {display=CGRect(origin:.zero,size:size)}
        else {
            let ratio=min((size.width-66)/rawSize.width,(size.height-158)/rawSize.height,1.5)
            let w=rawSize.width*ratio,h=rawSize.height*ratio
            display=CGRect(x:(size.width-w)/2,y:((size.height-84)-h)/2,width:w,height:h)
        }
        panel=KeyPanel(contentRect:screen.frame,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        super.init()
        panel.setFrame(screen.frame,display:false)
        panel.level = .screenSaver
        panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.stationary,.ignoresCycle]
        panel.isOpaque=true;panel.hidesOnDeactivate=false;panel.hasShadow=false;panel.acceptsMouseMovedEvents=true
        panel.isReleasedWhenClosed=false;panel.isMovable=false;panel.animationBehavior = .none
        canvas.owner=self
        canvas.frame=CGRect(origin:.zero,size:size);panel.contentView=canvas
        tool=NSHostingView(rootView:ScanTools(model:model,send:{[weak self] action in self?.command(action)}))
        hint=PassiveHint(rootView:ScanHint(model:model))
        canvas.addSubview(hint);canvas.addSubview(tool);positionTools()
        panel.delegate=self
    }
    func begin(){
        panel.makeKeyAndOrderFront(nil);panel.makeFirstResponder(canvas)
        armed=true
        appObserver=NotificationCenter.default.addObserver(forName:NSApplication.didChangeScreenParametersNotification,object:nil,queue:.main){[weak self] _ in self?.stop()}
        spaceObserver=NSWorkspace.shared.notificationCenter.addObserver(forName:NSWorkspace.activeSpaceDidChangeNotification,object:nil,queue:.main){[weak self] _ in self?.stop()}
        recognize(image,frame:display)
    }
    private func positionTools(){
        let w: CGFloat = model.frameMode ? 160 : (model.mode == .combine ? 404 : 310)
        let y = top ? max(32, panel.screen?.safeAreaInsets.top ?? 0) + 6 : canvas.bounds.height - 58
        tool.frame = CGRect(x: (canvas.bounds.width - w) / 2, y: y, width: w, height: 40)
        let width = min(340, canvas.bounds.width - 20)
        hint.frame = CGRect(x: (canvas.bounds.width - width) / 2, y: top ? y + 46 : y - 33, width: width, height: 27)
    }
    private func recognize(_ img:CGImage,frame:CGRect){
        ticket+=1
        let token=ticket
        model.loading=true;model.show("正在识别…", persistent:true);positionTools()
        focused=nil;anchor=nil;span=nil;chosen=[];model.count=0;saved=[:]
        phrases=[];areas=[];canvas.needsDisplay=true
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            let result=Result {try Reader.recognize(img)}
            DispatchQueue.main.async{ [weak self] in
                guard let self, self.ticket==token,!self.stopped else{return}
                self.model.loading=false
                switch result {
                case let .success(items):
                    self.phrases=items.filter{!$0.text.isEmpty && $0.text.count==$0.boxes.count}
                    self.areas=self.phrases.map{HitArea($0.boxes,in:frame,size:CGSize(width:img.width,height:img.height))}
                    self.instruction()
                    self.moved(self.canvas.convert(self.panel.mouseLocationOutsideOfEventStream,from:nil))
                    if self.phrases.isEmpty {self.model.show("未找到文字，按 R 框选重试",persistent:true)}
                case .failure:
                    self.model.show("识别失败，按 R 缩小范围",persistent:true)
                }
                self.canvas.needsDisplay=true
            }
        }
    }
    private func instruction(){
        if model.frameMode {model.show("");return}
        switch model.mode {
        case .many: model.show("点句收下  ·  拖选片段  ·  右键拆词  ·  ⇧ 加备注")
        case .word: model.show("点一句，按词或按字选")
        case .combine: model.show(chosen.isEmpty ? "点选多句，按原文顺序拼接" : combined.replacingOccurrences(of:"\n",with:"　"))
        }
    }
    private var combined:String {SelectionRules.compose(phrases.map(\.text),chosen)}
    private func stop(_ message:String?=nil,_ id:UUID?=nil){
        guard !stopped else{return}
        stopped=true;armed=false;ticket+=1;model.show("")
        if let o=appObserver {NotificationCenter.default.removeObserver(o)}
        if let o=spaceObserver {NSWorkspace.shared.notificationCenter.removeObserver(o)}
        if let popup {panel.removeChildWindow(popup);popup.orderOut(nil)};popup=nil;panel.delegate=nil;panel.orderOut(nil);canvas.owner=nil
        finish(message,id)
    }
    func windowDidResignKey(_ notification:Notification) {
        guard armed,!stopped else{return}
        DispatchQueue.main.async{[weak self] in
            guard let self,self.armed,!self.panel.isKeyWindow,self.popup==nil else{return}
            self.stop()
        }
    }
    func cancel(){stop()}
    private func complete() {
        if let last=undoIDs.last {stop("已收下 \(undoIDs.count) 条",last)} else {stop()}
    }
    func escape(){
        if popup != nil {dismissPicker();return}
        if model.frameMode {command("frame");return}
        if anchor != nil {anchor=nil;span=nil;model.show("");canvas.needsDisplay=true;return}
        complete()
    }
    private func index(_ p:CGPoint)->Int? {
        var best=CGFloat.infinity,found:Int?
        for (i,a) in areas.enumerated(){if let s=a.score(at:p),s<best {best=s;found=i}}
        return found
    }
    func moved(_ p:CGPoint){
        guard !model.loading,popup==nil,anchor==nil else{return}
        if model.frameMode {NSCursor.crosshair.set();return}
        let i=index(p)
        (i==nil ? NSCursor.arrow : NSCursor.pointingHand).set()
        if focused != i {focused=i;canvas.needsDisplay=true}
    }
    func down(_ p:CGPoint,_ flags:NSEvent.ModifierFlags){
        guard !model.loading else{return}
        if popup != nil {dismissPicker();return}
        if model.frameMode {regionOrigin=p;marquee=nil;return}
        guard let i=index(p) else{model.show("这里没有文字，按 R 框选");return}
        if (model.mode == .word && !flags.contains(.option)) || flags.contains(.control){word(at:p);return}
        focused=i;span=nil;anchor=(p,i,areas[i].nearest(p),flags.contains(.option),flags.contains(.shift));canvas.needsDisplay=true
    }
    func drag(_ p:CGPoint){
        if let a=regionOrigin {
            marquee=CGRect(x:min(a.x,p.x),y:min(a.y,p.y),width:abs(p.x-a.x),height:abs(p.y-a.y)).intersection(display)
            canvas.needsDisplay=true;return
        }
        guard let a=anchor,model.mode != .combine,hypot(p.x-a.pt.x,p.y-a.pt.y)>3 || span != nil else{return}
        let b=areas[a.row].nearest(p)
        span=min(a.letter,b)..<(max(a.letter,b)+1)
        if let r=span {
            let hint = a.copy ? "松开复制" : a.annotate ? "松开写备注" : "松开收下"
            model.show(hint + "  ·  " + String(Array(phrases[a.row].text)[r]), persistent:true)
        }
        canvas.needsDisplay=true
    }
    func up(_ p:CGPoint){
        if regionOrigin != nil {
            drag(p);regionOrigin=nil
            guard let m=marquee,m.width>14,m.height>9 else{marquee=nil;canvas.needsDisplay=true;model.show("框选范围太小");return}
            let region=CGRect(x:(m.minX-display.minX)*rawSize.width/display.width,y:(m.minY-display.minY)*rawSize.height/display.height,width:m.width*rawSize.width/display.width,height:m.height*rawSize.height/display.height).integral
            guard let sub=image.cropping(to:region) else{marquee=nil;model.show("请在图片内框选");canvas.needsDisplay=true;return}
            model.frameMode=false;marquee=nil;recognize(sub,frame:m);return
        }
        guard let a=anchor else{return}
        drag(p)
        let original=phrases[a.row].text
        let range = span ?? 0..<original.count
        let text=span.map{String(Array(original)[$0]).trimmingCharacters(in:.whitespacesAndNewlines)} ?? original
        anchor=nil;span=nil;canvas.needsDisplay=true
        guard !text.isEmpty else{instruction();return}
        if a.copy {copyPlain(text);model.show("已复制");return}
        if model.mode == .combine {
            if chosen.contains(a.row){chosen.remove(a.row)}else{chosen.insert(a.row)}
            model.count=chosen.count;instruction();return
        }
        if a.annotate {
            model.show("")
            presentPicker(at: p, row: a.row, initial: range)
            return
        }
        if model.mode == .many,let id=saved[a.row],text==original {undo(id);return}
        _=save(text,row:a.row)
    }
    private func save(_ text:String,row:Int?,note:String="")->String?{
        let raw=row.map{phrases[$0].text} ?? text
        let clip=Clip(text:text,source:source,context:raw==text ? "" : raw,note:note)
        do {
            let inserted=try store(clip)
            // 所有入口共用同一份本次撤回记录。已存在的摘录不加入，避免误删旧记录。
            if inserted {
                undoIDs.append(clip.id)
                if let i=row,text==raw {saved[i]=clip.id}
            }
            model.undoable = !undoIDs.isEmpty
            if !inserted && !note.isEmpty { return "原句已在句库，请先复制备注，再到句库补充。" }
            let savedHint = note.isEmpty ? "已收下" : "已连同备注收下"
            model.show(inserted ? "\(savedHint) · 本次 \(undoIDs.count) 条" : "已在句库")
            canvas.needsDisplay=true
            return nil
        } catch {
            model.show("收藏失败，可按 ⌘C 复制。"+error.localizedDescription,persistent:true)
            return error.localizedDescription
        }
    }
    private func undo(_ id:UUID){
        do{
            try remove(id);saved=saved.filter{$0.value != id};undoIDs.removeAll{$0==id}
            model.undoable = !undoIDs.isEmpty;model.show("已撤回一条");canvas.needsDisplay=true
        }catch{model.show(error.localizedDescription,persistent:true)}
    }
    func word(at p:CGPoint){
        guard !stopped,!model.loading,popup==nil,!model.frameMode,let i=index(p) else{return}
        presentPicker(at:p,row:i,initial:nil)
    }
    private func presentPicker(at p:CGPoint,row i:Int,initial:Range<Int>?) {
        focused=i;canvas.needsDisplay=true;anchor=nil;span=nil
        let s=phrases[i].text
        let w=min(520,panel.frame.width-32),h=min(CGFloat(s.count < 32 ? 370 : (s.count < 64 ? 408 : 460)),panel.frame.height-72)
        let pt=panel.convertPoint(toScreen:canvas.convert(p,to:nil))
        let x=max(panel.frame.minX+14,min(pt.x-w*0.38,panel.frame.maxX-w-14))
        let y=max(panel.frame.minY+16,min(pt.y-24-h>panel.frame.minY ? pt.y-h-24 : pt.y+28,panel.frame.maxY-h-36))
        let sub=KeyPanel(contentRect:CGRect(x:x,y:y,width:w,height:h),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        sub.level = .screenSaver;sub.isReleasedWhenClosed=false;sub.isOpaque=false;sub.backgroundColor = .clear
        sub.hasShadow=true;sub.hidesOnDeactivate=false
        let view=WordPicker(sentence:s,initial:initial,source:source,
                            keepsContext:!UserDefaults.standard.bool(forKey:"skipContext"),
                            submit:{[weak self] text,note in
            guard let self,!self.stopped,self.popup != nil else{return "请重新摘录。"}
            if let failure=self.save(text,row:i,note:note){return failure}
            self.model.mode = .many
            self.positionTools()
            self.dismissPicker()
            return nil
        },close:{[weak self] in self?.dismissPicker()})
        sub.contentView=NSHostingView(rootView:view.frame(width:w,height:h).clipShape(RoundedRectangle(cornerRadius:16)))
        popup=sub;panel.addChildWindow(sub,ordered:.above);sub.makeKeyAndOrderFront(nil)
    }
    private func dismissPicker(){
        guard let pop=popup else{return}
        panel.removeChildWindow(pop);pop.orderOut(nil)
        panel.makeKeyAndOrderFront(nil);panel.makeFirstResponder(canvas)
        popup=nil
    }
    private func command(_ op:String){
        guard !stopped else{return}
        if op=="exit" {complete();return}
        if popup != nil {dismissPicker()}
        defer {panel.makeFirstResponder(canvas);canvas.needsDisplay=true}
        switch op {
        case "move":top.toggle();positionTools()
        case "frame":
            model.frameMode.toggle();marquee=nil;regionOrigin=nil;anchor=nil;span=nil;focused=nil
            instruction();positionTools()
        case "undo":if let id=undoIDs.last{undo(id)}
        case "copy":
            if model.mode == .combine && !chosen.isEmpty {
                copyPlain(combined);model.show("已复制拼摘")
            } else if let i=focused {
                let original=phrases[i].text
                copyPlain(span.map{String(Array(original)[$0])} ?? original);model.show("已复制")
            }
        case "save":
            guard model.mode == .combine,!chosen.isEmpty else{return}
            if save(combined,row:chosen.count==1 ? chosen.first : nil)==nil {
                chosen.removeAll();model.count=0
            }
        default:
            guard let n=Int(op),let m=ScanMode(rawValue:n) else{return}
            anchor=nil;span=nil;marquee=nil;regionOrigin=nil
            model.mode=m;model.frameMode=false;instruction();positionTools()
        }
    }
    func key(_ e:NSEvent){
        if e.keyCode==53{escape();return}
        guard !model.loading,regionOrigin==nil else{return}
        // 拖选期间固定原句，避免方向键把字符范围带到另一句。⌘C 只复制，不在松手时再收藏。
        if anchor != nil {
            if e.modifierFlags.contains(.command),e.keyCode==8 {
                command("copy");anchor=nil;span=nil;canvas.needsDisplay=true
            }
            return
        }
        if e.modifierFlags.contains(.command){
            if e.keyCode==8{command("copy")}
            if e.keyCode==6{command("undo")}
            return
        }
        switch e.keyCode {
        case 15:command("frame")
        case 17:command("move")
        case 18,19,20:command(String(Int(e.keyCode)-17))
        case 125,124,126,123:
            guard !areas.isEmpty else{return}
            let dir=(e.keyCode==125 || e.keyCode==124) ? 1 : -1
            focused=min(areas.count-1,max(0,(focused ?? (dir>0 ? -1:areas.count))+dir));canvas.needsDisplay=true
        case 36,49:
            if model.mode == .combine,e.keyCode==36,!chosen.isEmpty{command("save");return}
            if let i=focused,let box=areas[i].runs.first{
                let p=CGPoint(x:box.midX,y:box.midY);down(p,[]);up(p)
            }
        default:break
        }
    }
    func paint(_ rect:NSRect){
        NSColor(white:0.13,alpha:1).setFill();rect.fill()
        shot.draw(in:display,from:.zero,operation:.copy,fraction:1,respectFlipped:true,hints:[.interpolation:NSImageInterpolation.high])
        func fill(_ boxes:[CGRect],_ fillColor:NSColor,_ selected:Bool=false){
            for b in boxes where !b.isNull {
                let r=b.insetBy(dx:-1.3,dy:-0.8)
                fillColor.setFill();NSBezierPath(roundedRect:r,xRadius:3,yRadius:3).fill()
                accent.withAlphaComponent(selected ? 1 : 0.8).setFill()
                CGRect(x:r.minX,y:r.maxY-1.5,width:r.width,height:1.5).fill()
            }
        }
        if model.frameMode {
            let path=NSBezierPath(rect:canvas.bounds)
            if let m=marquee,!m.isEmpty {path.appendRect(m);path.windingRule = .evenOdd}
            NSColor.black.withAlphaComponent(0.26).setFill();path.fill()
            if let m=marquee,!m.isEmpty {accent.setStroke();let l=NSBezierPath(rect:m);l.lineWidth=2;l.stroke()};return
        }
        if model.mode == .combine || model.mode == .many {
            let marked = model.mode == .combine ? chosen : Set(saved.keys)
            for i in marked where areas.indices.contains(i) {fill(areas[i].runs,accent.withAlphaComponent(0.20),true)}
        }
        if let i=focused,areas.indices.contains(i){
            let boxes=span.map{HitArea.join(areas[i].glyphs[$0])} ?? areas[i].runs
            fill(boxes,accent.withAlphaComponent(0.15))
        }
    }
}
