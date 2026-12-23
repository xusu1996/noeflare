import {Editor,Mark,mergeAttributes} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {TaskItem, TaskList} from '@tiptap/extension-list'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import {TextSelection,Selection} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import {toMarkdown,fromMarkdown,plainText} from './markdown.js'
import {$,all,el,button,action,toast,report,openMenu,closeMenu,place,dialog} from './ui.js'

const Citation=Mark.create({
 name:'shijuMark',excludes:'shijuMark',inclusive:false,
 addAttributes:()=>({qid:{default:null,parseHTML:node=>node.getAttribute('data-qid'),renderHTML:a=>({'data-qid':a.qid})}}),
 addMarkView:()=>({mark})=>{
  const dom=el('span',null,'shiju-mark');dom.dataset.qid=mark.attrs.qid
  return {dom,contentDOM:dom,ignoreMutation:m=>m.type==='attributes'&&m.target===dom&&m.attributeName==='class'}
 },
 parseHTML:()=>[{tag:'span.shiju-mark[data-qid]'}],
 renderHTML:({HTMLAttributes})=>['span',mergeAttributes({class:'shiju-mark'},HTMLAttributes),0]
})

export function used(doc) {
 const ids=new Set()
 function walk(node){
  if(node.text?.trim())for(const mark of node.marks||[])if(mark.type==='shijuMark' && mark.attrs?.qid)ids.add(mark.attrs.qid)
  node.content?.forEach(walk)
 }
 walk(doc)
 return ids
}
export const blank=()=>({type:'doc',content:[{type:'paragraph'}]})
export function createStudio(api){
 const canvas=$('#canvas'),body=$('#body'),title=$('#title'),raw=$('#raw'),bubble=$('#bubble'),menu=$('#menu')
 const grip=$('#grip'),caret=$('#caret'),tail=$('#tail')
 let editor,editingMD=false,mdBase,dragging=null,block=null,flash,suggestion=null,sourceTimer
 let peek=false,showTime=false,count=0,fromBlock=null,hitIndex=0,matches=[]
 const work=()=>api.current()
 const setHeight=t=>{t.style.height='auto';t.style.height=(t.scrollHeight+2)+'px'}
 const updateStats=()=>{
  $('#stats').textContent=showTime? Math.floor(count/(api.rate?.()||240))+'分'+String(Math.floor(count*60/(api.rate?.()||240))%60).padStart(2,'0')+'秒' : count+' 字'
  $('#stats').title=showTime?'按 '+(api.rate?.()||240)+' 字/分钟估算，点击查看字数':'点击估算口播时长'
  $('#switch span').textContent=work().title||'未命名'+(work().kind==='script'?'脚本':'文章')
  $('#switch').title='切换稿件 · '+api.stageName(work())
  $('#undo').disabled=editingMD||!editor.can().undo()
  $('#redo').disabled=editingMD||!editor.can().redo()
 }
 function sync(changed=false){
  const draft=work()
  const ids=used(draft.doc)
  $('#refs').textContent='引用 '+ids.size
  count=Array.from(plainText(draft.doc).replace(/\s/g,'')).length
  updateStats()
  if(changed)api.changed(ids)
  else api.usage(ids)
 }
 function flushRaw() {
  clearTimeout(sourceTimer)
  if(!editingMD)return
  const next=fromMarkdown(raw.value,mdBase)
  editor.schema.nodeFromJSON(next).check()
  if(JSON.stringify(next)!==JSON.stringify(work().doc)){
   work().doc=next
   sync(true)
  }
 }
 function source(on){
  if(on===editingMD)return
  closeMenu();suggestion=null;bubble.hidden=true;grip.hidden=true;hideSearch()
  if(on){
   mdBase=work().doc
   raw.value=toMarkdown(mdBase)
  }else{
   flushRaw()
   if(JSON.stringify(work().doc)!==JSON.stringify(mdBase)){
    const node=editor.schema.nodeFromJSON(work().doc)
    const tr=closeHistory(editor.state.tr).replaceWith(0,editor.state.doc.content.size,node.content)
    editor.view.dispatch(tr.setMeta("preventUpdate",true))
   }
  }
  editingMD=on;body.hidden=on;raw.hidden=!on;$('#md').classList.toggle('on',on)
  if(on){setHeight(raw);raw.focus()}else editor.commands.focus()
  updateStats()
 }
 function load(){
  if(editor)editor.destroy()
  editingMD=false;body.hidden=false;raw.hidden=true
  $('#md').classList.remove('on');hideSearch();closeMenu()
  bubble.hidden=true;grip.hidden=true;block=null;suggestion=null
  const d=work();title.value=d.title;showTime=d.kind==='script'
  editor=new Editor({
   element:body,content:d.doc,enableContentCheck:true,injectCSS:false,
   extensions:[StarterKit.configure({heading:{levels:[1,2,3]},dropcursor:false,
    link:{openOnClick:false,autolink:false,linkOnPaste:false,protocols:['https','http']}}),
    Citation,TaskList,TaskItem.configure({nested:true}),Highlight,Placeholder.configure({placeholder:'开始写作，输入 / 选择格式，@ 引用句子…',showOnlyCurrent:false})],
   editorProps:{
    scrollMargin:{top:36,bottom:112,left:8,right:8},scrollThreshold:{top:5,bottom:88,left:0,right:0},
    attributes:{spellcheck:'false','aria-label':'稿件正文',role:'textbox','aria-multiline':'true'},
    handleKeyDown(_v,e){
     if(e.isComposing||e.keyCode===229)return false
     if(menu.dataset.mode==='suggest'&&!menu.hidden){
      const items=[...menu.querySelectorAll('button:not(:disabled)')]
      if(items.length&&['ArrowDown','ArrowUp','Enter','Tab'].includes(e.key)){
       e.preventDefault()
       if(['Tab','Enter'].includes(e.key))items.find(i=>i.classList.contains('hot'))?.click()
       else {
        let i=items.findIndex(i=>i.classList.contains('hot'))
        items.forEach(x=>x.classList.remove('hot'))
        const item=items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]
        item.classList.add('hot');item.scrollIntoView({block:'nearest'})
       }
       return true
      }
     }
     if(e.metaKey&&e.key.toLowerCase()==='k'){e.preventDefault();link();return true}
     return false
    },
    transformPastedHTML(html){
     // Clipboard markup can carry formatting, never pretend it is a local citation.
     return html.replace(/data-qid\s*=/ig,'data-foreign-id=')
    }
   },
   onContentError:({error})=>{throw error},
   onUpdate:({editor:ed})=>{
    if(ed!==editor)return
    block=null;grip.hidden=true
    if(menu.dataset.mode==='block')closeMenu()
    work().doc=ed.getJSON();sync(true)
    if(!$('#findbar').hidden)scanHits()
    if(!ed.view.composing)queueMicrotask(suggest)
   },
   onSelectionUpdate:()=>{if(menu.dataset.mode==='suggest')closeMenu();requestAnimationFrame(showBubble)},
   onBlur:()=>{bubble.hidden=true}
  })
  editor.view.dom.addEventListener('compositionend',()=>setTimeout(suggest,10))
  sync()
  canvas.scrollTop=0;resize()
 }
 function resize(){requestAnimationFrame(()=>{setHeight(title);if(editingMD)setHeight(raw);grip.hidden=true})}
 title.oninput=()=>{setHeight(title);work().title=title.value;sync(true)}
 title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(editingMD)raw.focus();else {editor.view.focus();editor.commands.setTextSelection(1)}}}
 raw.oninput=()=>{setHeight(raw);clearTimeout(sourceTimer);sourceTimer=setTimeout(()=>{try{flushRaw()}catch(e){report(e)}},230);api.pending()}
 action($('#stats'),()=>{showTime=!showTime;updateStats()})
 action($('#md'),()=>source(!editingMD))
 action($('#undo'),()=>editor.chain().focus().undo().run())
 action($('#redo'),()=>editor.chain().focus().redo().run())
 action($('#refs'),()=>{
  flushRaw()
  const ids=[...used(work().doc)]
  const cols=ids.map(id=>{
   const q=api.lookup(id)
   return [q?.text||'已移除的摘录',()=>reveal(id,'click'),q?.source||'定位']
  })
  openMenu($('#refs'),[[(peek?'✓ ':'')+'在正文标出引用',()=>{peek=!peek;body.classList.toggle('peek',peek)}],null,...(cols.length?cols:['还没有引用'])],true)
 })

 function reveal(id,mode){
  clearTimeout(flash)
  const reset=()=>all('#body .lit').forEach(n=>n.classList.remove('lit'))
  reset()
  if(mode==='leave')return
  if(editingMD&&mode!=='click')return
  if(editingMD)source(false)
  const nodes=all('#body [data-qid]').filter(n=>n.dataset.qid===id)
  nodes.forEach(n=>n.classList.add('lit'))
  const rect=nodes[0]?.getBoundingClientRect(),area=canvas.getBoundingClientRect()
  if(rect&&(rect.top<area.top+20||rect.bottom>area.bottom-90))nodes[0].scrollIntoView({behavior:'smooth',block:'center'})
  if(mode==='click')flash=setTimeout(reset,1900)
 }
 function dispatch(tr,pos) {
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(tr.doc.content.size,pos)),-1))
  editor.view.dispatch(closeHistory(tr).scrollIntoView())
  editor.view.dispatch(closeHistory(editor.state.tr))
  editor.view.focus()
 }
 function insert(q,where) {
  if(!q?.text)return
  source(false)
  const {state}=editor
  const mark=state.schema.marks.shijuMark.create({qid:q.id})
  const chunks=q.text.split(/\r?\n/),nodes=[]
  chunks.forEach((v,i)=>{
   if(i)nodes.push(state.schema.nodes.hardBreak.create())
   if(v)nodes.push(state.schema.text(v,[mark]))
  })
  let tr=state.tr
  const before=tr.doc.content.size
  if(where?.inline!=null){
   const p=where.inline
   if(!state.doc.resolve(p).parent.type.allowsMarkType(mark.type)){toast('代码块中无法保留引用，请拖到段落边缘。');return}
   tr.replaceWith(p,where.to??p,nodes)
   dispatch(tr,p+nodes.reduce((n,x)=>n+x.nodeSize,0))
  }else{
   const p=where?.pos??before
   const node=state.schema.nodes.paragraph.create(null,nodes)
   if(state.doc.childCount===1&&state.doc.firstChild.type.name==='paragraph'&&!state.doc.firstChild.content.size){
    tr.replaceWith(0,before,node);dispatch(tr,node.nodeSize-1)
   }else{
    tr.insert(p,node);dispatch(tr,p+node.nodeSize-1)
   }
  }
  reveal(q.id,'click')
 }
 function blocks(){
  const result=[]
  editor.state.doc.forEach((node,pos,index)=>{
   const dom=editor.view.nodeDOM(pos)
   if(dom?.getBoundingClientRect)result.push({pos,node,index,dom,rect:dom.getBoundingClientRect()})
  })
  return result
 }
 function nearest(y){
  const parts=blocks()
  return parts.find(b=>y<=b.rect.bottom+4)||parts.at(-1)
 }
 function targetAt(x,y) {
  const b=nearest(y)
  if(!b)return null
  const {rect:r,pos,node}=b
  if(y<r.top+5 || y>r.bottom-5 || fromBlock!=null || !node.isTextblock){
   const above=y<(r.top+r.bottom)/2
   return {pos:above?pos:pos+node.nodeSize,x:r.left,y:above?r.top-4:r.bottom+4,w:r.width}
  }
  const info=editor.view.posAtCoords({left:Math.min(Math.max(x,r.left+1),r.right-2),top:y})
  const index=Math.max(pos+1,Math.min(info?.pos??(pos+1+node.content.size),pos+1+node.content.size))
  const rect=editor.view.coordsAtPos(index)
  return {inline:index,x:rect.left,y:rect.top,h:Math.max(18,rect.bottom-rect.top)}
 }
 function cleanDrag(){
  caret.hidden=true;fromBlock=null;dragging=null;tail.classList.remove('over')
  canvas.classList.remove('dragging')
 }
 function placeDrop(e) {
  const bounds=canvas.getBoundingClientRect()
  if(e.clientY<bounds.top+38)canvas.scrollTop-=11
  if(e.clientY>bounds.bottom-42)canvas.scrollTop+=11
  const t=targetAt(e.clientX,e.clientY)
  if(!t)return null
  caret.hidden=false
  Object.assign(caret.style,{left:t.x+'px',top:t.y+'px',height:(t.h||2)+'px',width:(t.w||2)+'px'})
  caret.classList.toggle('line',!!t.w)
  return t
 }
 canvas.addEventListener('dragover',e=>{
  if(!dragging&&fromBlock==null)return
  e.preventDefault();e.stopPropagation()
  e.dataTransfer.dropEffect=dragging?'copy':'move'
  placeDrop(e)
 },true)
 canvas.addEventListener('dragleave',e=>{
  if(!canvas.contains(e.relatedTarget))caret.hidden=true
 })
 canvas.addEventListener('drop',e=>{
  if(!dragging&&fromBlock==null)return
  e.preventDefault();e.stopPropagation()
  try{
   const t=placeDrop(e)
   if(!t)return
   if(dragging)insert(dragging,t)
   else move(fromBlock,t.pos)
  }finally{cleanDrag()}
 },true)
 window.addEventListener('dragend',cleanDrag)
 window.addEventListener('drop',cleanDrag)
 function isCurrent(b){return b && b.pos<editor.state.doc.content.size && editor.state.doc.nodeAt(b.pos)===b.node}
 function move(b,to){
  if(!isCurrent(b))return
  const start=b.pos,end=start+b.node.nodeSize
  if(to==null||to>=start&&to<=end)return
  const dest=to>end?to-b.node.nodeSize:to
  dispatch(editor.state.tr.delete(start,end).insert(dest,b.node),dest+1)
 }
 canvas.addEventListener('mousemove',e=>{
  if(editingMD||dragging||fromBlock||e.target===grip)return
  const b=nearest(e.clientY)
  if(!b||e.clientY<b.rect.top-7||e.clientY>b.rect.bottom+8){grip.hidden=true;return}
  block=b
  grip.style.top=b.rect.top-$('#canvas article').getBoundingClientRect().top+1+'px'
  grip.hidden=false
 })
 canvas.onmouseleave=()=>{if(!fromBlock)grip.hidden=true}
 grip.ondragstart=e=>{
  if(!isCurrent(block)){e.preventDefault();return}
  fromBlock=block
  e.dataTransfer.setData('text/plain',block.node.textContent)
  e.dataTransfer.effectAllowed='move'
 }
 action(grip,()=>{
  if(!isCurrent(block))return
  const b=block, allBlocks=blocks(), next=allBlocks[b.index+1],prev=allBlocks[b.index-1]
  const at=()=>editor.chain().focus().setTextSelection(b.pos+1)
  const join=prev?.node.type.name==='paragraph'&&b.node.type.name==='paragraph'
  openMenu(grip,[['转为小标题',()=>at().setHeading({level:2}).run()],['转为正文',()=>at().setParagraph().run()],
   ['与上段合并',join?()=>dispatch(editor.state.tr.join(b.pos),b.pos-1):null],
   ['上移',prev?()=>move(b,prev.pos):null],['下移',next?()=>move(b,next.pos+next.node.nodeSize):null],
   ['复制一段',()=>dispatch(editor.state.tr.insert(b.pos,b.node),b.pos+1)],
   ['删除段落',()=>dispatch(editor.state.tr.delete(b.pos,b.pos+b.node.nodeSize),b.pos),null,'danger']],false,'block')
 })
 canvas.addEventListener('scroll',()=>{bubble.hidden=true;grip.hidden=true;closeMenu()})
 tail.onclick=()=>{editor.view.focus();editor.commands.setTextSelection(editor.state.doc.content.size-1);editor.commands.scrollIntoView()}
 async function link(){
  const existing=editor.getAttributes('link').href||''
  const href=await dialog('插入链接','只支持网页链接。留空可移除。','确定',existing)
  if(href==null)return
  if(!href.trim()){editor.chain().focus().extendMarkRange('link').unsetLink().run();return}
  try{
   const url=new URL(href)
   if(!/^https?:$/.test(url.protocol))throw Error()
   editor.chain().focus().extendMarkRange('link').setLink({href:url.href}).run()
  }catch{toast('请填写完整的网页链接。')}
 }
 const formats=[
  ['正文',c=>c.setParagraph(),'⌥⌘0'],['一级标题',c=>c.setHeading({level:1}),'H1'],['二级标题',c=>c.setHeading({level:2}),'H2'],['三级标题',c=>c.setHeading({level:3}),'H3'],
  ['项目列表',c=>c.toggleBulletList(),'•'],['编号列表',c=>c.toggleOrderedList(),'1.'],['任务清单',c=>c.toggleTaskList(),'☑'],['引用段落',c=>c.toggleBlockquote(),'“ ”'],
  ['代码块',c=>c.toggleCodeBlock(),'{}'],['分隔线',c=>c.setHorizontalRule(),'—']
 ]
 function formatMenu(){
  source(false)
  openMenu($('#editOptions'),formats.map(([s,f,k])=>[s,()=>f(editor.chain().focus()).run(),k]),true)
 }
 function suggest(){
  if(!editor.isFocused||editor.view.composing||editingMD)return
  const {empty,$from}=editor.state.selection
  const pre=$from.parent.textBetween(0,$from.parentOffset,'',' ')
  const m=pre.match(/(?:^|\s)(\/)([^/\s]{0,14})$/)||pre.match(/(@)([^@\s]{0,30})$/)
  if(!empty||!m||$from.parent.type.spec.code){
   if(menu.dataset.mode==='suggest')closeMenu()
   return
  }
  const key=m[2].toLowerCase(),end=$from.pos,start=end-key.length-1
  suggestion={from:start,to:end}
  const remove=()=>editor.chain().focus().deleteRange({from:start,to:end})
  const items=m[1]==='@'?api.quotes().filter(q=>[q.text,q.note,q.source].join(' ').toLowerCase().includes(key)).slice(0,15)
   .map(q=>[q.text,()=>insert(q,{inline:start,to:end}),q.source]):
   [['调取句子',()=>remove().insertContent('@').run(),'@'],...formats.map(([s,f,k])=>[s,()=>f(remove()).run(),k])].filter(([s,,k])=>(s+k).toLowerCase().includes(key))
  if(!items.length){closeMenu();return}
  if(m[1]==='@'&&!document.querySelector('#desk[data-left=on]'))window.dispatchEvent(new Event('focuslibrary'))
  openMenu(editor.view.coordsAtPos(end),items,false,'suggest')
  menu.querySelector('button')?.classList.add('hot')
 }
 function showBubble(){
  bubble.hidden=true
  if(!editor?.isFocused||editor.state.selection.empty||editingMD||!$('#findbar').hidden)return
  const sel=window.getSelection()
  if(!sel?.rangeCount)return
  const rect=sel.getRangeAt(0).getBoundingClientRect()
  if(!rect.width)return
  bubble.replaceChildren()
  for(const [label,fn,tag] of [['B',c=>c.toggleBold(),'bold'],['I',c=>c.toggleItalic(),'italic'],['U',c=>c.toggleUnderline(),'underline'],['S',c=>c.toggleStrike(),'strike'],['高亮',c=>c.toggleHighlight(),'highlight'],['H2',c=>c.toggleHeading({level:2}),'heading'],['链接',null,'link'],['清格式',c=>c.unsetBold().unsetItalic().unsetUnderline().unsetStrike().unsetHighlight().unsetLink().unsetCode()]]){
   const b=button(label,()=>{if(fn){fn(editor.chain().focus()).run();showBubble()}else link()},tag&&editor.isActive(tag)?'selected':'')
   b.onmousedown=e=>e.preventDefault();bubble.append(b)
  }
  if(api.connected?.()){
   const micro=button('原位微改',()=>{bubble.hidden=true;window.dispatchEvent(new Event('noe-micro'))},'askAI')
   micro.onmousedown=e=>e.preventDefault();bubble.append(micro)
  }
  const ask=button(api.connected?.()?'Noe 深聊':'问 AI',()=>window.dispatchEvent(new Event('ask-selection')),'askAI')
  ask.onmousedown=e=>e.preventDefault()
  bubble.append(ask)
  bubble.hidden=false
  bubble.style.top=Math.max(4,rect.top>canvas.getBoundingClientRect().top+48?rect.top-43:rect.bottom+6)+'px'
  bubble.style.left=Math.max(4,Math.min(innerWidth-bubble.offsetWidth-5,rect.left+rect.width/2-bubble.offsetWidth/2))+'px'
 }
 document.addEventListener('mouseup',()=>requestAnimationFrame(showBubble))
 function outline(){
  source(false)
  const rows=[]
  editor.state.doc.descendants((n,p)=>{if(n.type.name==='heading')rows.push([n.textContent||'无标题',()=>editor.chain().focus().setTextSelection(p+1).scrollIntoView().run(),'H'+n.attrs.level])})
  openMenu($('#editOptions'),rows.length?rows:['使用 / 添加标题后，这里会显示大纲'],true)
 }
 function scanHits(){
  const q=$('#needle').value
  matches=[]
  if(q)editor.state.doc.descendants((n,p)=>{
   if(!n.isTextblock)return
   const s=n.textBetween(0,n.content.size,'','\ufffc')
   for(let i=0;(i=s.indexOf(q,i))>=0;i+=q.length)matches.push({from:p+1+i,to:p+1+i+q.length})
  })
  if(hitIndex>=matches.length)hitIndex=0
  $('#found').textContent=(matches.length?hitIndex+1:0)+'/'+matches.length
 }
 function locate(delta=0){
  scanHits()
  if(!matches.length)return
  hitIndex=(hitIndex+delta+matches.length)%matches.length
  $('#found').textContent=(hitIndex+1)+'/'+matches.length
  editor.commands.setTextSelection(matches[hitIndex])
  editor.view.domAtPos(matches[hitIndex].from).node.parentElement?.scrollIntoView({block:'nearest'})
  editor.commands.scrollIntoView()
 }
 function replace(every){
  scanHits();if(!matches.length)return
  const tr=editor.state.tr
  for(const m of (every?[...matches].reverse():[matches[hitIndex]])){
   tr.insertText($('#replacement').value,m.from,m.to)
  }
  editor.view.dispatch(closeHistory(tr));locate()
 }
 function hideSearch(){$('#findbar').hidden=true}
 function find(){source(false);$('#findbar').hidden=false;$('#needle').focus();$('#needle').select();locate()}
 $('#needle').oninput=()=>{hitIndex=0;locate()}
 $('#findbar').onkeydown=e=>{if(e.key==='Escape'){hideSearch();editor.commands.focus()}if(e.key==='Enter'&&!e.isComposing)locate(e.shiftKey?-1:1)}
 action($('#prevHit'),()=>locate(-1));action($('#nextHit'),()=>locate(1))
 action($('#replace'),()=>replace(false));action($('#allHits'),()=>replace(true));action($('#hideFind'),hideSearch)
 return {load,insert,reveal,resize,find,formatMenu,outline,flushRaw,source,updateStats,
  locate(event,commit=false){
   const {clientX:x,clientY:y}=event
   if(!dragging||!canvas.contains(document.elementFromPoint(x,y))){caret.hidden=true;return}
   const t=placeDrop(event)
   if(commit&&t)insert(dragging,t)
  },
  onDrag(q){dragging=q;if(!q)cleanDrag();else {source(false);canvas.classList.add('dragging');grip.hidden=true}},
  focusTitle(){title.focus();title.select()},
  undo(){editor.chain().focus().undo().run()},redo(){editor.chain().focus().redo().run()},
  get editor(){return editor}}
}
