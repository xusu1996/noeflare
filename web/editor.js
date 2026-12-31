import {Editor,Mark,Node,mergeAttributes} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {TaskItem, TaskList} from '@tiptap/extension-list'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import {Selection,Plugin,PluginKey} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {closeHistory} from '@tiptap/pm/history'
import { fmtShortcut } from './platform.js'
import {toMarkdown,fromMarkdown,plainText,isVideoAssetURL} from './markdown.js'
import {ImageBlock,VideoBlock} from './editor-extensions/media-blocks.ts'
import {$,all,el,button,action,toast,report,openMenu,closeMenu,getMenuMode,handleSuggestKey,dialog} from './ui.js'
import {updateEditorBubble,hideEditorBubble,isEditorBubbleInteracting} from './components/EditorSelectionBubble.tsx'
import {openEditorMemoryMention,closeEditorMemoryMention,isEditorMemoryMentionOpen,handleEditorMemoryMentionKey} from './components/EditorMemoryMention.tsx'
import {openEditorFindBar,closeEditorFindBar,isEditorFindBarOpen,rescanEditorFindBar} from './components/EditorFindBar.tsx'

const fmtTimecode = sec => {
 const s = Math.max(0, Math.floor(sec || 0))
 return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0')
}

const scriptTimecodeKey = new PluginKey('nf-script-timecodes')
const aiSelectionLockKey = new PluginKey('nf-ai-selection-lock')

const makeAiSelectionLockPlugin = getRange => new Plugin({
 key: aiSelectionLockKey,
 props: {
  decorations(state) {
   const range = getRange()
   if (!range) return DecorationSet.empty
   const max = state.doc.content.size
   const from = Math.max(0, Math.min(range.from, max))
   const to = Math.max(from, Math.min(range.to, max))
   if (from >= to) return DecorationSet.empty
   return DecorationSet.create(state.doc, [
    Decoration.inline(from, to, { class: 'nf-ai-target-span' })
   ])
  }
 }
})

const makeScriptTimecodePlugin = (getWork, getRate) => new Plugin({
 key: scriptTimecodeKey,
 props: {
  decorations(state) {
   const w = getWork()
   if (w?.kind !== 'script' && w?.kind !== 'video') return DecorationSet.empty
   const rate = Math.max(120, Number(getRate?.()) || 240)
   const decos = []
   let chars = 0
   state.doc.forEach((node, pos) => {
    const txt = node.textContent.replace(/\s/g, '')
    if (!txt.length) return
    const sec = (chars * 60) / rate
    const label = fmtTimecode(sec)
    // Use Decoration.node (attribute only) instead of Decoration.widget so ProseMirror
    // NEVER inserts foreign DOM nodes at cursor/IME boundaries (fixes Chinese Pinyin typing).
    decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-tc': label }))
    chars += Array.from(txt).length
   })
   return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty
  }
 }
})

const MISSING_CITE_TITLE='引用的语料不在当前库中（可在设置 → 存储空间导入，或正常编辑）'

const Citation=Mark.create({
 name:'corpusMark',excludes:'corpusMark',inclusive:false,
 addOptions:()=>({resolve:null}),
 addAttributes:()=>({qid:{default:null,parseHTML:node=>node.getAttribute('data-qid'),renderHTML:a=>({'data-qid':a.qid})}}),
 addMarkView(){
  const resolve=this.options.resolve
  return ({mark})=>{
   const qid=mark.attrs.qid
   const dom=el('span',null,'nf-corpus-mark');dom.dataset.qid=qid
   if(resolve && !resolve(qid)){
    dom.classList.add('is-missing')
    dom.title=MISSING_CITE_TITLE
   }
   return {dom,contentDOM:dom,ignoreMutation:m=>m.type==='attributes'&&m.target===dom&&(m.attributeName==='class'||m.attributeName==='title')}
  }
 },
 parseHTML:()=>[{tag:'span.nf-corpus-mark[data-qid]'},{tag:'span.shiju-mark[data-qid]'}],
 renderHTML:({HTMLAttributes})=>['span',mergeAttributes({class:'nf-corpus-mark'},HTMLAttributes),0]
})

const Callout=Node.create({
 name:'callout',group:'block',content:'block+',defining:true,
 parseHTML:()=>[{tag:'div.nf-ed-callout'}],
 renderHTML:()=>['div',{class:'nf-ed-callout'},0]
})

const SimpleTable=Node.create({
 name:'table',group:'block',content:'tableRow+',isolating:true,
 parseHTML:()=>[{tag:'table'}],
 renderHTML:()=>['div',{class:'nf-ed-table-wrap'},['table',{class:'nf-ed-table'},['tbody',0]]],
 addNodeView(){
  return ({getPos,editor})=>{
   const wrap=document.createElement('div')
   wrap.className='nf-ed-table-wrap'
   const table=document.createElement('table')
   table.className='nf-ed-table'
   const tbody=document.createElement('tbody')
   table.append(tbody)
   const tools=document.createElement('div')
   tools.className='nf-ed-table-tools'
   tools.contentEditable='false'
   const mk=(label,fn,cls='')=>{
    const b=document.createElement('button')
    b.type='button';b.textContent=label;if(cls)b.className=cls
    b.addEventListener('mousedown',e=>e.preventDefault())
    b.addEventListener('click',e=>{
     e.preventDefault();e.stopPropagation()
     const pos=typeof getPos==='function'?getPos():null
     if(pos==null)return
     const tbl=editor.state.doc.nodeAt(pos)
     if(!tbl||tbl.type.name!=='table')return
     fn(pos,tbl)
    })
    return b
   }
   tools.append(
    mk('+ 行',(pos,tbl)=>{
     const schema=editor.state.schema
     const cols=tbl.firstChild?.childCount||2
     const row=schema.nodes.tableRow.create(null,Array.from({length:cols},()=>schema.nodes.tableCell.create(null,schema.nodes.paragraph.create())))
     editor.view.dispatch(editor.state.tr.insert(pos+tbl.nodeSize-1,row))
    }),
    mk('+ 列',(pos,tbl)=>{
     const schema=editor.state.schema
     const tr=editor.state.tr
     let offset=pos+1
     for(let i=0;i<tbl.childCount;i++){
      const row=tbl.child(i)
      const cellType=i===0?schema.nodes.tableHeader:schema.nodes.tableCell
      const cell=cellType.create(null,schema.nodes.paragraph.create())
      tr.insert(tr.mapping.map(offset+row.nodeSize-1),cell)
      offset+=row.nodeSize
     }
     editor.view.dispatch(tr)
    }),
    mk('删表',(pos,tbl)=>{
     editor.view.dispatch(editor.state.tr.delete(pos,pos+tbl.nodeSize))
     editor.view.focus()
    },'danger')
   )
   wrap.append(table,tools)
   return {dom:wrap,contentDOM:tbody,stopEvent:e=>tools.contains(e.target)}
  }
 }
})

const SimpleTableRow=Node.create({
 name:'tableRow',content:'(tableCell | tableHeader)+',
 parseHTML:()=>[{tag:'tr'}],
 renderHTML:()=>['tr',0]
})

const SimpleTableHeader=Node.create({
 name:'tableHeader',content:'block+',isolating:true,
 parseHTML:()=>[{tag:'th'}],
 renderHTML:()=>['th',0]
})

const SimpleTableCell=Node.create({
 name:'tableCell',content:'block+',isolating:true,
 parseHTML:()=>[{tag:'td'}],
 renderHTML:()=>['td',0]
})

export function used(doc) {
 const ids=new Set()
 function walk(node){
  if(node.text?.trim())for(const mark of node.marks||[])if((mark.type==='corpusMark'||mark.type==='shijuMark') && mark.attrs?.qid)ids.add(mark.attrs.qid)
  node.content?.forEach(walk)
 }
 walk(doc)
 return ids
}
export const blank=()=>({type:'doc',content:[{type:'paragraph'}]})

function readBlobAsDataUrl(file){
 return new Promise((resolve,reject)=>{
  const fr=new FileReader()
  fr.onload=()=>resolve(String(fr.result||''))
  fr.onerror=reject
  fr.readAsDataURL(file)
 })
}

export function createStudio(api){
 const canvas=$('#canvas'),body=$('#body'),title=$('#title'),raw=$('#raw')
 const grip=$('#grip'),caret=$('#caret'),tail=$('#tail')
 let editor,editingMD=false,mdBase,dragging=null,block=null,flash,suggestion=null,sourceTimer
 let peek=false,count=0,fromBlock=null,inlinePluginKey=null,typingTimer=null,editorLoadGen=0
 let lockedSelectionRange=null
 const work=()=>api.current()
 const setHeight=t=>{t.style.height='auto';t.style.height=(t.scrollHeight+2)+'px'}
 const markTyping=()=>{
  $('#studio')?.classList.add('is-typing')
  clearTimeout(typingTimer)
  typingTimer=setTimeout(()=>$('#studio')?.classList.remove('is-typing'),1400)
 }
 const updateStats=()=>{
  const w=work()
  const isScript=w.kind==='script'||w.kind==='video'
  const rate=Math.max(120,Number(api.rate?.())||240)
  const totalSec=(count*60)/rate
  const studioEl=$('#studio')
  const wasScript=!!studioEl?.classList.contains('is-script')
  studioEl?.classList.toggle('is-script',isScript)
  if(wasScript!==isScript&&editor&&!editor.isDestroyed){
   queueMicrotask(()=>{
    if(editor&&!editor.isDestroyed){
     editor.view.dispatch(editor.state.tr.setMeta(scriptTimecodeKey,Date.now()))
    }
   })
  }
  $('#stats').textContent=count+' 字'
  $('#stats').title='点击查看字数与预计时长'
  const timeBtn=$('#speakTime')
  if(timeBtn){
   timeBtn.hidden=!isScript
   if(isScript){
    timeBtn.textContent=fmtTimecode(totalSec)
    timeBtn.title='预计口播总时长（按 '+rate+' 字/分钟估算），点击调整语速'
   }
  }
  $('#switch span').textContent=w.title||'未命名文稿'
  $('#switch').title='切换文稿 · '+api.stageName(w)
  $('#undo').disabled=editingMD||!editor?.can().undo()
  $('#redo').disabled=editingMD||!editor?.can().redo()
 }
 const hasCorpus=qid=>{
  if(!qid)return true
  if(api.lookup?.(qid))return true
  const lower=String(qid).toLowerCase()
  return !!api.quotes?.().some(q=>q?.id===qid||String(q?.qid||'').toLowerCase()===lower)
 }
 const refreshMissingMarks=()=>{
  if(!body)return
  for(const node of all('#body .nf-corpus-mark[data-qid]')){
   const missing=!hasCorpus(node.dataset.qid)
   node.classList.toggle('is-missing',missing)
   if(missing)node.title=MISSING_CITE_TITLE
   else node.removeAttribute('title')
  }
 }
 window.addEventListener('corpus-loaded',refreshMissingMarks)
 function sync(changed=false){
  const draft=work()
  const ids=used(draft.doc)
  const refsBtn=$('#refs')
  if(refsBtn){
   refsBtn.hidden=ids.size===0
   refsBtn.textContent='引用 '+ids.size
  }
  count=Array.from(plainText(draft.doc).replace(/\s/g,'')).length
  updateStats()
  refreshMissingMarks()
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
  lockedSelectionRange=null
  closeMenu();closeEditorMemoryMention();suggestion=null;hideEditorBubble(true);grip.hidden=true;hideSearch();closeInlineAI()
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

 async function saveAndInsertImageFile(file){
  const targetEditor=editor
  const targetWorkId=work()?.id
  const targetGen=editorLoadGen
  try{
   const dataUrl=await readBlobAsDataUrl(file)
   const spaceRoot=api.spaceRoot?.()||''
   const saved=await api.call('saveArticleAsset',{dataUrl,name:file.name||'image.png',spaceRoot})
   if(saved?.fileUrl){
    if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed||work()?.id!==targetWorkId){
     toast('已切换稿件，图片未插入当前稿件')
     return
    }
    source(false)
    editor.chain().focus().insertContent({type:'image',attrs:{src:saved.fileUrl,alt:saved.name||''}}).run()
    toast('已插入图片')
   }
  }catch(e){
   if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed)return
   report(e)
  }
 }

 async function insertImageMenu(anchor){
  openMenu(anchor,[
   ['选择本地图片…',async()=>{
    const targetEditor=editor
    const targetWorkId=work()?.id
    const targetGen=editorLoadGen
    try{
     const spaceRoot=api.spaceRoot?.()||''
     const saved=await api.call('pickArticleImage',{spaceRoot})
     if(!saved?.fileUrl)return
     if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed||work()?.id!==targetWorkId){
      toast('已切换稿件，图片未插入当前稿件')
      return
     }
     source(false)
     editor.chain().focus().insertContent({type:'image',attrs:{src:saved.fileUrl,alt:saved.name||''}}).run()
    }catch(e){
     if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed)return
     report(e)
    }
   }],
   ['从图片链接插入…',async()=>{
    const targetEditor=editor
    const targetWorkId=work()?.id
    const targetGen=editorLoadGen
    const url=await dialog('插入图片链接','粘贴 https:// 开头的图片地址。','插入','')
    if(!url?.trim())return
    try{
     const parsed=new URL(url.trim())
     if(!/^https?:$/.test(parsed.protocol))throw Error()
     if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed||work()?.id!==targetWorkId){
      toast('已切换稿件，图片未插入当前稿件')
      return
     }
     source(false)
     editor.chain().focus().insertContent({type:'image',attrs:{src:parsed.href,alt:''}}).run()
    }catch{
     if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed)return
     toast('请填写有效的网页图片链接')
    }
   }]
  ],false)
 }

 async function insertVideoPicker(){
  const targetEditor=editor
  const targetWorkId=work()?.id
  const targetGen=editorLoadGen
  try{
   const picked=await api.call('pickCorpusMedia',{mediaType:'video'})
   if(!picked||picked.cancelled||!picked.sourcePath)return
   const spaceRoot=api.spaceRoot?.()||''
   const saved=await api.call('saveArticleAsset',{filePath:picked.sourcePath,name:picked.fileName||'video.mp4',spaceRoot})
   if(!saved?.fileUrl)return
   if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed||work()?.id!==targetWorkId){
    toast('已切换稿件，视频未插入当前稿件')
    return
   }
   source(false)
   editor.chain().focus().insertContent({type:'video',attrs:{src:saved.fileUrl,alt:saved.name||''}}).run()
   toast('已插入视频')
  }catch(e){
   if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed)return
   report(e)
  }
 }

 function insertTable(rows=3,cols=3){
  source(false)
  const s=editor.state.schema
  const tableRows=[]
  for(let r=0;r<rows;r++){
   const cells=[]
   for(let c=0;c<cols;c++){
    const type=r===0?s.nodes.tableHeader:s.nodes.tableCell
    cells.push(type.create(null,s.nodes.paragraph.create(null,r===0?s.text(`标题 ${c+1}`):null)))
   }
   tableRows.push(s.nodes.tableRow.create(null,cells))
  }
  const tbl=s.nodes.table.create(null,tableRows)
  const tr=editor.state.tr.replaceSelectionWith(tbl)
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
 }

 function insertCallout(){
  source(false)
  const s=editor.state.schema
  const box=s.nodes.callout.create(null,s.nodes.paragraph.create())
  const tr=editor.state.tr.replaceSelectionWith(box)
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
 }

 function closeInlineAI(){
  if(inlinePluginKey&&editor&&!editor.isDestroyed){
   try{editor.unregisterPlugin(inlinePluginKey)}catch{}
  }
  inlinePluginKey=null
 }

 function openInlineAI(){
  source(false)
  closeInlineAI()
  if(!editor||editor.isDestroyed)return
  const doc=editor.state.doc
  const insertPos=editor.state.selection.$to.depth?editor.state.selection.$to.after(1):editor.state.selection.to
  const safePos=Math.min(insertPos,doc.content.size)
  const key=new PluginKey('nf-inline-ai')
  inlinePluginKey=key
  const host=document.createElement('div')
  host.className='nf-inline-ai'
  host.contentEditable='false'
  const input=document.createElement('input')
  input.type='text'
  input.placeholder='描述要在此处生成、续写或整理的内容…'
  const send=document.createElement('button')
  send.type='button'
  send.className='nf-inline-ai-send'
  send.textContent='↑'
  send.title='生成并插入'
  const close=document.createElement('button')
  close.type='button'
  close.className='nf-inline-ai-x'
  close.textContent='×'
  close.title='关闭 (Esc)'
  let running=false
  const runGen=async()=>{
   const prompt=input.value.trim()
   if(!prompt||running)return
   const targetEditor=editor
   const targetWorkId=work()?.id
   const targetGen=editorLoadGen
   running=true;send.textContent='…';send.disabled=true;input.disabled=true
   try{
    if(!api.inlineAI)throw Error('AI 内核尚未就绪，请稍后再试')
    const before=doc.textBetween(Math.max(0,safePos-1200),safePos,'\n')
    const after=doc.textBetween(safePos,Math.min(doc.content.size,safePos+600),'\n')
    const res=await api.inlineAI({title:work().title||'',before,after,instruction:prompt})
    if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed||work()?.id!==targetWorkId){
     toast('已切换稿件，行内 AI 生成结果未插入当前稿件')
     return
    }
    if(!res?.text)throw Error('没有生成内容')
    const parsed=fromMarkdown(res.text)
    const frag=targetEditor.schema.nodeFromJSON(parsed).content
    closeInlineAI()
    const posNow=Math.min(safePos,targetEditor.state.doc.content.size)
    targetEditor.view.dispatch(closeHistory(targetEditor.state.tr).insert(posNow,frag).scrollIntoView())
    targetEditor.view.focus()
    toast(res.truncated?'已原地插入生成内容（注意：达到单次长度上限，内容可能不完整）':'已原地插入生成内容')
   }catch(e){
    if(targetGen!==editorLoadGen||editor!==targetEditor||!targetEditor||targetEditor.isDestroyed)return
    report(e)
    running=false;send.textContent='↑';send.disabled=false;input.disabled=false;input.focus()
   }
  }
  input.addEventListener('keydown',e=>{
   e.stopPropagation()
   if(e.key==='Escape'){closeInlineAI();editor.view.focus()}
   if(e.key==='Enter'&&!e.isComposing){e.preventDefault();runGen()}
  })
  send.addEventListener('click',runGen)
  close.addEventListener('click',()=>{closeInlineAI();editor.view.focus()})
  host.append(input,send,close)
  const plugin=new Plugin({
   key,
   props:{
    decorations(state){
     const p=Math.min(safePos,state.doc.content.size)
     return DecorationSet.create(state.doc,[Decoration.widget(p,()=>host,{key:'nf-inline-ai-w',side:1,stopEvent:()=>true,ignoreSelection:true})])
    }
   }
  })
  editor.registerPlugin(plugin)
  requestAnimationFrame(()=>{input.focus();host.scrollIntoView({block:'nearest',behavior:'smooth'})})
 }

 function load(){
  editorLoadGen++
  lockedSelectionRange=null
  if(editor)editor.destroy()
  editingMD=false;body.hidden=false;raw.hidden=true;inlinePluginKey=null
  $('#md').classList.remove('on');hideSearch();closeMenu();closeEditorMemoryMention()
  hideEditorBubble(true);grip.hidden=true;block=null;suggestion=null
  const d=work();title.value=d.title
  editor=new Editor({
   element:body,content:d.doc,enableContentCheck:true,injectCSS:false,
   extensions:[
    StarterKit.configure({heading:{levels:[1,2,3]},dropcursor:false,
     link:{openOnClick:false,autolink:false,linkOnPaste:false,protocols:['https','http']}}),
    Citation.configure({resolve:hasCorpus}),ImageBlock,VideoBlock,Callout,SimpleTable,SimpleTableRow,SimpleTableHeader,SimpleTableCell,
    TaskList,TaskItem.configure({nested:true}),Highlight,
    Placeholder.configure({placeholder:'写下第一句，输入 / 插入内容，@ 调取记忆',showOnlyCurrent:false})
   ],
   editorProps:{
    scrollMargin:{top:60,bottom:112,left:8,right:8},scrollThreshold:{top:12,bottom:88,left:0,right:0},
    attributes:{spellcheck:'false','aria-label':'文章正文',role:'textbox','aria-multiline':'true'},
    handlePaste(_v,e){
     const items=[...(e.clipboardData?.items||[])]
     const img=items.find(it=>it.type.startsWith('image/'))?.getAsFile()
     if(img){e.preventDefault();saveAndInsertImageFile(img);return true}
     return false
    },
    handleDrop(_v,e){
     const file=[...(e.dataTransfer?.files||[])].find(f=>f.type.startsWith('image/'))
     if(file){e.preventDefault();saveAndInsertImageFile(file);return true}
     return false
    },
    handleKeyDown(_v,e){
     if(e.isComposing||e.keyCode===229)return false
     if(handleEditorMemoryMentionKey(e))return true
     if(handleSuggestKey(e))return true
     if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();link();return true}
     return false
    },
    transformPastedHTML(html){
     return html.replace(/data-qid\s*=/ig,'data-foreign-id=')
    }
   },
   onContentError:({error})=>{throw error},
   onUpdate:({editor:ed})=>{
    if(ed!==editor)return
    block=null;grip.hidden=true
    if(getMenuMode()==='block')closeMenu()
    work().doc=ed.getJSON();sync(true);markTyping()
    if(isEditorFindBarOpen())rescanEditorFindBar(ed)
    if(!ed.view.composing)queueMicrotask(suggest)
   },
   onSelectionUpdate:()=>{
    if(getMenuMode()==='suggest')closeMenu()
    if(isEditorMemoryMentionOpen()&&!editor.view.composing)queueMicrotask(suggest)
    if(!isEditorBubbleInteracting())requestAnimationFrame(showBubble)
   },
   onBlur:()=>{if(!isEditorBubbleInteracting())hideEditorBubble()}
  })
  editor.registerPlugin(makeScriptTimecodePlugin(work, () => api.rate?.() || 240))
  editor.registerPlugin(makeAiSelectionLockPlugin(() => lockedSelectionRange))
  editor.view.dom.addEventListener('compositionend',()=>setTimeout(suggest,10))
  sync()
  canvas.scrollTop=0;resize()
 }
 function resize(){requestAnimationFrame(()=>{setHeight(title);if(editingMD)setHeight(raw);grip.hidden=true})}
 title.addEventListener('compositionstart',()=>{title.dataset.composing='1'})
 title.addEventListener('compositionend',()=>{delete title.dataset.composing})
 title.addEventListener('blur',()=>{
  if(title.dataset.composing)return
  api.onTitleBlur?.()
 })
 title.oninput=()=>{
  setHeight(title)
  work().title=title.value
  sync(true)
  markTyping()
  window.dispatchEvent(new CustomEvent('article-title-changed',{
   detail:{workId:work().hlink?.id||work().id,localId:work().id,title:title.value}
  }))
 }
 title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(editingMD)raw.focus();else {editor.view.focus();editor.commands.setTextSelection(1)}}}
 raw.oninput=()=>{setHeight(raw);clearTimeout(sourceTimer);sourceTimer=setTimeout(()=>{try{flushRaw()}catch(e){report(e)}},230);api.pending()}
 const refreshTimecodes=()=>{
  if(editor&&!editor.isDestroyed){
   editor.view.dispatch(editor.state.tr.setMeta(scriptTimecodeKey,Date.now()))
  }
 }
 const toggleKind=()=>{
  const w=work()
  const isScriptLike=w.kind==='script'||w.kind==='video'
  w.kind=isScriptLike?'article':'script'
  updateStats()
  refreshTimecodes()
  sync(true)
  toast(!isScriptLike?`已开启口播计时模式（按 ${api.rate?.()||240} 字/分钟实时估算）`:'已切回文章模式')
 }
 action($('#stats'),()=>{
  const rate=Math.max(120,Number(api.rate?.())||240)
  const paras=editor?editor.state.doc.childCount:0
  const readMin=Math.max(1,Math.ceil(count/400))
  const speakTime=fmtTimecode((count*60)/rate)
  openMenu($('#stats'),[
   '文稿统计',
   {label:`总字数`,detail:`${count} 字`,onClick:null},
   {label:`段落数`,detail:`${paras} 段`,onClick:null},
   {label:`预计阅读`,detail:`约 ${readMin} 分钟`,onClick:null},
   {label:`预计口播 (${rate}字/分)`,detail:speakTime,onClick:null}
  ],true)
 })
 action($('#speakTime'),()=>{
  const currentRate=Math.max(120,Number(api.rate?.())||240)
  openMenu($('#speakTime'),[
   '调整口播语速（实时重算时间码）',
   ...[180,210,240,280,320].map(r=>[
    (currentRate===r?'✓ ':'')+`${r} 字 / 分钟`,
    ()=>{api.setRate?.(r);updateStats();refreshTimecodes();toast(`已按 ${r} 字/分钟更新口播时长`)},
    r===180?'舒缓':r===210?'自然':r===240?'标准':r===280?'偏快':'高密度'
   ])
  ],false)
 })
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
  const w=work()
  const rows=[
   [(peek?'✓ ':'')+'在正文中标出引用',()=>{peek=!peek;body.classList.toggle('peek',peek)}],
   ...(api.checkCites && w?.hlink?.id && !w?.unmaterialized ? [{label:'核对全文引用',icon:'check-circle',onClick:()=>api.checkCites(w)}] : []),
   null,
   ...(cols.length?cols:['还没有引用'])
  ]
  openMenu($('#refs'),rows,true)
 })

 // Orthogonal left capsule: T (paragraph typography only) | + (insert blocks & AI only)
 const triggerAtMention=()=>{
  source(false)
  const {$from}=editor.state.selection
  const pre=$from.parent.textBetween(0,$from.parentOffset,'',' ')
  const prefix=pre.length&&!/\s$/.test(pre)?' @':'@'
  editor.chain().focus().insertContent(prefix).run()
  suggest()
 }
 const insertBlocks=[
  ['AI 原地生成内容…',()=>openInlineAI(),'✨'],
  ['调取记忆…',triggerAtMention,'@'],
  null,
  ['插入图片…',()=>insertImageMenu($('#edAdd')),'图'],
  ['插入视频…',()=>insertVideoPicker(),'影'],
  ['插入表格 (3×3)',()=>insertTable(3,3),'表'],
  ['提示框 (Callout)',()=>insertCallout(),'块'],
  ['代码块',()=>{source(false);editor.chain().focus().toggleCodeBlock().run()},'{}'],
  ['分隔线',()=>{source(false);editor.chain().focus().setHorizontalRule().run()},'—']
 ]
 $('#edFmt')?.addEventListener('click',e=>{e.stopPropagation();formatMenu(e.currentTarget)})
 $('#edAdd')?.addEventListener('click',e=>{e.stopPropagation();openMenu(e.currentTarget,insertBlocks,false)})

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
  const mark=state.schema.marks.corpusMark.create({qid:q.id})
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
  if(dragging||fromBlock!=null){
   e.preventDefault();e.stopPropagation()
   if(e.dataTransfer)e.dataTransfer.dropEffect=dragging?'copy':'move'
   placeDrop(e)
   return
  }
  if([...(e.dataTransfer?.types||[])].includes('Files')){e.preventDefault();canvas.classList.add('dragging')}
 },true)
 canvas.addEventListener('dragleave',e=>{if(!canvas.contains(e.relatedTarget)){caret.hidden=true;canvas.classList.remove('dragging')}})
 canvas.addEventListener('drop',e=>{
  const imgFile=[...(e.dataTransfer?.files||[])].find(f=>f.type.startsWith('image/'))
  if(imgFile&&!dragging&&fromBlock==null){e.preventDefault();e.stopPropagation();cleanDrag();saveAndInsertImageFile(imgFile);return}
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
 canvas.addEventListener('scroll',()=>{if(!isEditorBubbleInteracting())hideEditorBubble();closeEditorMemoryMention();grip.hidden=true;closeMenu()})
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
  ['正文',c=>c.setParagraph(),fmtShortcut('⌥⌘0')],['一级标题',c=>c.setHeading({level:1}),'H1'],['二级标题',c=>c.setHeading({level:2}),'H2'],['三级标题',c=>c.setHeading({level:3}),'H3'],
  ['项目列表',c=>c.toggleBulletList(),'•'],['编号列表',c=>c.toggleOrderedList(),'1.'],['任务清单',c=>c.toggleTaskList(),'☑'],['引用段落',c=>c.toggleBlockquote(),'“ ”']
 ]
 function formatMenu(anchor=$('#edFmt')||$('#editOptions')){
  source(false)
  openMenu(anchor,formats.map(([s,f,k])=>[s,()=>f(editor.chain().focus()).run(),k]),anchor===$('#editOptions'))
 }
 function stripCorpusMarksFromJSON(node){
  if(!node||typeof node!=='object')return node
  if(Array.isArray(node.marks)){
   node.marks=node.marks.filter(m=>m?.type!=='corpusMark'&&m?.type!=='shijuMark')
   if(!node.marks.length)delete node.marks
  }
  if(Array.isArray(node.content))node.content.forEach(stripCorpusMarksFromJSON)
  return node
 }
 function insertMemoryPlain(item,fallbackStart,fallbackEnd){
  if(!editor||editor.isDestroyed)return
  const rawText=typeof item==='string'?item:(item?.text||item?.content||'')
  const cleanText=String(rawText).replace(/\s*\[@q-[0-9a-z]{4,32}\]/gi,'').trim()
  if(!cleanText)return
  source(false)
  const {state}=editor
  const {$from}=state.selection
  const pre=$from.parent.textBetween(0,$from.parentOffset,'',' ')
  const liveMatch=pre.match(/(?:^|\s)@([^@\s]{0,40})$/)
  const maxPos=state.doc.content.size
  let start=Math.max(0,Math.min(maxPos,fallbackStart))
  let end=Math.max(start,Math.min(maxPos,fallbackEnd))
  if(liveMatch){
   end=$from.pos
   start=Math.max(0,end-liveMatch[1].length-1)
  }
  const hasBlockMd=/!\[[^\]]*\]\([^)]+\)|\n\s*\n|^\s*(?:#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```)/m.test(cleanText)
  if(hasBlockMd){
   const parsed=stripCorpusMarksFromJSON(fromMarkdown(cleanText))
   const blocksJson=Array.isArray(parsed?.content)?parsed.content:[]
   if(blocksJson.length){
    editor.chain().focus().deleteRange({from:start,to:end}).insertContent(blocksJson).run()
    return
   }
  }
  const chunks=cleanText.split(/\r?\n/)
  const nodes=[]
  chunks.forEach((v,i)=>{
   if(i)nodes.push(state.schema.nodes.hardBreak.create())
   if(v)nodes.push(state.schema.text(v))
  })
  if(!nodes.length)return
  const tr=state.tr.replaceWith(start,end,nodes)
  dispatch(tr,start+nodes.reduce((n,x)=>n+x.nodeSize,0))
 }
 function suggest(){
  if(!editor||editor.isDestroyed)return
  if(editingMD){closeEditorMemoryMention();return}
  if(!editor.isFocused||editor.view.composing)return
  const {empty,$from}=editor.state.selection
  if(!empty||$from.parent.type.spec.code){
   if(getMenuMode()==='suggest')closeMenu()
   closeEditorMemoryMention()
   return
  }
  const pre=$from.parent.textBetween(0,$from.parentOffset,'',' ')
  const atMatch=pre.match(/(?:^|\s)@([^@\s]{0,40})$/)
  if(atMatch){
   if(getMenuMode()==='suggest')closeMenu()
   const query=atMatch[1],end=$from.pos,start=end-query.length-1
   suggestion={from:start,to:end}
   const coords=editor.view.coordsAtPos(end)
   openEditorMemoryMention({
    top:coords.bottom+6,
    left:coords.left,
    anchorTop:coords.top,
    query,
    onSelect:item=>insertMemoryPlain(item,start,end),
   })
   return
  }
  closeEditorMemoryMention()
  const m=pre.match(/(?:^|\s)(\/)([^/\s]{0,14})$/)
  if(!m){
   if(getMenuMode()==='suggest')closeMenu()
   return
  }
  const key=m[2].toLowerCase(),end=$from.pos,start=end-key.length-1
  suggestion={from:start,to:end}
  const remove=()=>editor.chain().focus().deleteRange({from:start,to:end})
  const slashExtras=[
   ['AI 原地生成内容',()=>{remove().run();openInlineAI()},'✨'],
   ['插入图片',()=>{remove().run();insertImageMenu($('#editOptions')||$('#edAdd'))},'图'],
   ['插入视频',()=>{remove().run();insertVideoPicker()},'影'],
   ['插入表格',()=>{remove().run();insertTable(3,3)},'表'],
   ['提示框',()=>{remove().run();insertCallout()},'块'],
   ['代码块',()=>remove().toggleCodeBlock().run(),'{}'],
   ['分隔线',()=>remove().setHorizontalRule().run(),'—'],
   ['调取记忆',()=>{remove().insertContent('@').run();suggest()},'@']
  ]
  const items=[...slashExtras,...formats.map(([s,f,k])=>[s,()=>f(remove()).run(),k])].filter(([s,,k])=>(s+k).toLowerCase().includes(key))
  if(!items.length){closeMenu();return}
  openMenu(editor.view.coordsAtPos(end),items,false,'suggest')
 }
 function snapshotEditorSelection(){
  if(!editor||editor.isDestroyed)return null
  const {from,to,empty}=editor.state.selection
  if(empty)return null
  const doc=editor.state.doc
  const text=doc.textBetween(from,to,'\n')
  const beforeContext=doc.textBetween(Math.max(0,from-900),from,'\n')
  const afterContext=doc.textBetween(to,Math.min(doc.content.size,to+600),'\n')
  const paragraphTexts=[]
  const paragraphIndices=[]
  let blockIdx=0
  doc.forEach((node,pos)=>{
   const chunk=toMarkdown({type:'doc',content:[node.toJSON()]}).trim()
   if(!chunk)return
   const span=['bulletList','orderedList','taskList','blockquote','codeBlock'].includes(node.type.name)?1:chunk.split(/\n{2,}/).length
   if(to>pos&&from<pos+node.nodeSize){
    const txt=node.textContent.trim()
    if(txt)paragraphTexts.push(txt)
    for(let i=0;i<span;i++)paragraphIndices.push(blockIdx+i)
   }
   blockIdx+=span
  })
  return {
   text,from,to,beforeContext,afterContext,
   title:work()?.title||'',
   paragraphTexts,paragraphIndices,
   noHeading:!!work()?.noHeading
  }
 }
 function setSelectionLock(range){
  lockedSelectionRange=range&&typeof range.from==='number'&&typeof range.to==='number'&&range.to>range.from
   ? {from:range.from,to:range.to}
   : null
  if(editor&&!editor.isDestroyed){
   editor.view.dispatch(editor.state.tr.setMeta(aiSelectionLockKey,Date.now()))
  }
 }
 function replaceEditorRange(from,to,replacementText){
  if(!editor||editor.isDestroyed)return false
  const clean=String(replacementText||'').trim()
  if(!clean)return false
  lockedSelectionRange=null
  const docSize=editor.state.doc.content.size
  const safeFrom=Math.max(0,Math.min(from,docSize))
  const safeTo=Math.max(safeFrom,Math.min(to,docSize))
  const $from=editor.state.doc.resolve(safeFrom)
  const $to=editor.state.doc.resolve(safeTo)
  const isSingleLine=!/[\r\n]/.test(clean)
  const isBlockMarkdown=/^(?:#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|---)/m.test(clean)

  if($from.sameParent($to)&&$from.parent.isTextblock&&isSingleLine&&!isBlockMarkdown){
   const tr=closeHistory(editor.state.tr)
    .insertText(clean,safeFrom,safeTo)
    .setMeta(aiSelectionLockKey,Date.now())
   editor.view.dispatch(tr.scrollIntoView())
   try{editor.commands.setTextSelection({from:safeFrom,to:safeFrom+clean.length})}catch{}
   editor.view.focus()
   return true
  }

  try{
   const parsed=fromMarkdown(clean)
   const frag=editor.schema.nodeFromJSON(parsed).content
   if($from.sameParent($to)&&$from.parent.isTextblock&&frag.childCount===1&&frag.firstChild?.isTextblock&&!isBlockMarkdown){
    const tr=closeHistory(editor.state.tr)
     .replaceWith(safeFrom,safeTo,frag.firstChild.content)
     .setMeta(aiSelectionLockKey,Date.now())
    editor.view.dispatch(tr.scrollIntoView())
    editor.view.focus()
    return true
   }
   const tr=closeHistory(editor.state.tr)
    .replaceWith(safeFrom,safeTo,frag)
    .setMeta(aiSelectionLockKey,Date.now())
   editor.view.dispatch(tr.scrollIntoView())
   editor.view.focus()
   return true
  }catch{
   const tr=closeHistory(editor.state.tr)
    .insertText(clean,safeFrom,safeTo)
    .setMeta(aiSelectionLockKey,Date.now())
   editor.view.dispatch(tr.scrollIntoView())
   editor.view.focus()
   return true
  }
 }
 function showBubble(){
  if(isEditorBubbleInteracting())return
  if(!editor?.isFocused||editor.state.selection.empty||editingMD||isEditorFindBarOpen()){hideEditorBubble();return}
  const sel=window.getSelection()
  if(!sel?.rangeCount){hideEditorBubble();return}
  const rect=sel.getRangeAt(0).getBoundingClientRect()
  if(!rect.width){hideEditorBubble();return}
  const estW=384
  const canvasTop=canvas.getBoundingClientRect().top
  const bodyTop=body.getBoundingClientRect().top
  const minSafeTop=Math.max(canvasTop+56,bodyTop+6)
  const aboveTop=rect.top-48
  const top=Math.max(4,aboveTop>=minSafeTop?aboveTop:rect.bottom+10)
  const left=Math.max(8,Math.min(innerWidth-estW-8,rect.left+rect.width/2-estW/2))
  updateEditorBubble({
   top,
   left,
   rectTop:rect.top,
   rectBottom:rect.bottom,
   rectLeft:rect.left,
   rectWidth:rect.width,
   connected:!!api.connected?.(),
   marks:{
    bold:editor.isActive('bold'),
    italic:editor.isActive('italic'),
    underline:editor.isActive('underline'),
    strike:editor.isActive('strike'),
    highlight:editor.isActive('highlight'),
    heading:editor.isActive('heading'),
    link:editor.isActive('link'),
   },
   onFormat:key=>{
    const chain=editor.chain().focus()
    if(key==='bold')chain.toggleBold().run()
    else if(key==='italic')chain.toggleItalic().run()
    else if(key==='underline')chain.toggleUnderline().run()
    else if(key==='strike')chain.toggleStrike().run()
    else if(key==='highlight')chain.toggleHighlight().run()
    else if(key==='heading')chain.toggleHeading({level:2}).run()
    else if(key==='clear')chain.unsetBold().unsetItalic().unsetUnderline().unsetStrike().unsetHighlight().unsetLink().unsetCode().run()
    showBubble()
   },
   onLink:()=>link(),
   onAsk:()=>window.dispatchEvent(new Event('ask-selection')),
   snapshotSelection:snapshotEditorSelection,
   setSelectionLock,
   replaceSelectionRange:replaceEditorRange,
   onRefocusEditor:()=>editor?.view?.focus(),
  })
 }
 document.addEventListener('mouseup',()=>{if(!isEditorBubbleInteracting())requestAnimationFrame(showBubble)})
 function outline(){
  source(false)
  const rows=[]
  editor.state.doc.descendants((n,p)=>{if(n.type.name==='heading')rows.push([n.textContent||'无标题',()=>editor.chain().focus().setTextSelection(p+1).scrollIntoView().run(),'H'+n.attrs.level])})
  openMenu($('#editOptions'),rows.length?rows:['使用 / 添加标题后，这里会显示大纲'],true)
 }
 function hideSearch(){closeEditorFindBar(false)}
 function find(){source(false);openEditorFindBar(editor)}
 window.addEventListener('editor-insert-image',e=>{
  const {fileUrl,name,mediaKind}=e.detail||{}
  if(!fileUrl||!editor||editor.isDestroyed)return
  source(false)
  const isVid=mediaKind==='video'||isVideoAssetURL(fileUrl)
  editor.chain().focus().insertContent({type:isVid?'video':'image',attrs:{src:fileUrl,alt:name||''}}).run()
  toast(isVid?'已插入视频到当前文章':'已插入图片到当前文章')
 })
 return {load,insert,reveal,resize,find,formatMenu,outline,flushRaw,source,updateStats,openInlineAI,insertTable,toggleKind,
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
