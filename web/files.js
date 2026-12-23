// Editing state stays in DraftFile. Markdown mirrors only the title and visible text.
import {exportMarkdown,fromMarkdown,plainText} from './markdown'
import {blank} from './editor'
import {toast,dialog,report} from './ui'

export function fileWorkspace({native,call,notify,save,flush,openWork,bind,db,empty,validate}) {
 let state={folders:[],files:{},root:''}
 const failures=new Map(),retry=new Set()
 const all=()=>db().works
 const lookup=x=>x&&state.files?.[x.id]
 const error=x=>failures.get(x?.id)||(x?.rebindPending&&!retry.has(x.id)?'上次另建文件未确认完成，请核对后另建文件。':'')
 const folders=()=>Array.from(new Set([...(state.folders||[]),...(db().importFolders||[]),...all().map(x=>x.folder)].filter(f=>typeof f==='string'&&f.length)))
 function set(value){
  if(!value)return
  state=value
  if(value.warning)toast(value.warning)
  notify()
 }
 function mark(x){
  if(x.fileManaged&&native&&x.status!=='trash'&&x.status!=='archived'){
   x.filePending=(x.filePending||0)+1
  }
 }
 function prepare(x){
  x.fileManaged=native
  if(x.title.trim()||plainText(x.doc).trim())mark(x)
  return x
 }
 function plan(){
  if(!native)return []
  return all().filter(x=>x.fileManaged&&x.filePending&&!error(x)&&!['trash','archived'].includes(x.status)).map(x=>({
   x,token:x.filePending,op:retry.has(x.id)?'workspaceRebind':'workspaceSync',
   data:{id:x.id,title:x.title,folder:x.folder||'',text:exportMarkdown(x),expectBound:!!(x.fileBound||lookup(x))}
  }))
 }
 async function sync(jobs){
  let changed=false
  for(const {x,token,op,data} of jobs){
   try{
    if(!data.text.trim()&&!data.expectBound){if(x.filePending===token)delete x.filePending;changed=true;continue}
    const meta=await call(op,data)
    if(!meta?.fileName)throw Error('没有返回文档位置。')
    state.files[x.id]=meta
    x.folder=meta.folder
    x.fileBound=true
    delete x.rebindPending
    if(x.filePending===token)delete x.filePending
    changed=true
   }catch(e){
    const msg=e.message||String(e)
    failures.set(x.id,msg)
    toast('稿库已保存，文档待同步。'+msg)
   }finally{retry.delete(x.id)}
  }
  if(jobs.length)notify()
  return changed
 }
 async function link(x,another=false){
  if(!await flush())return
  if(!exportMarkdown(x).trim()){toast('先写下标题或正文。');return}
  if(another||!x.fileManaged){
   const folder=[state.root,x.folder].filter(Boolean).join('/')
   if(!await dialog(another?'另建 Markdown 文件？':'为本稿建立 Markdown 文件？','将在 '+folder+' 建立独立文件，后续编辑自动更新它。已有文档保持不变，个人备注和对话不会写入。','建立文件'))return
  }
  failures.delete(x.id)
  if(another){x.rebindPending=true;retry.add(x.id)}
  x.fileManaged=true;mark(x)
  if(await save()&&!error(x)&&lookup(x))toast('已同步到 '+lookup(x).fileName)
 }
 function menu(x){
  if(!native)return []
  const rows=[]
  if(lookup(x))rows.push(['在访达显示文档',()=>call('workspaceReveal',{id:x.id})])
  if(error(x)||x.filePending){
   if(!x.rebindPending)rows.push(['重试文档写入',()=>link(x)])
   rows.push(['另建文件并关联…',()=>link(x,true)])
  }
  else if(!lookup(x))rows.push(['关联 Markdown 文件…',()=>link(x)])
  return rows
 }
 async function mkdir(folder){
  try{
   if(native)set(await call('workspaceMkdir',{folder}))
   else{(db().importFolders??=[]).push(folder);await save();notify()}
   return true
  }catch(e){report(e);return false}
 }
 async function importRows(rows,dir){
  if(!rows?.length)return
  if(!await flush())return
  const added=[],existing=[],names=new Set(db().importFolders||[])
  for(const row of rows){
   if(row.folder)names.add(row.folder)
   if(row.empty)continue
   const old=all().find(x=>x.id===row.knownID||(row.path&&x.importPath===row.path))
   if(old){existing.push(old);continue}
   const x=empty()
   x.folder=row.folder||'';x.importPath=row.path;x.importName=row.fileName
   if(/\.txt$/i.test(row.fileName)){
    x.doc={type:'doc',content:row.text.split(/\r?\n/).map(text=>text?{type:'paragraph',content:[{type:'text',text}]}:{type:'paragraph'})}
   }else x.doc=fromMarkdown(row.text)
   const first=x.doc.content[0]
   if(first?.type==='heading'&&first.attrs.level===1){
    x.title=plainText({type:'doc',content:[x.doc.content.shift()]})
    if(!x.doc.content.length)x.doc=blank()
   }else x.title=row.fileName.replace(/\.(md|markdown|txt)$/i,'')
   validate(x.doc);bind(x);added.push(x)
  }
  db().importFolders=Array.from(names)
  all().unshift(...added)
  const target=added[0]||existing.find(x=>!['trash','archived'].includes(x.status))
  if(target)openWork(target,dir?'home':'split')
  if(!await save())return
  notify()
  toast(added.length?'已导入 '+added.length+' 份本地副本，原文件未改动':existing.length?'已有本地副本，未重复导入':'已打开文件夹')
 }
 async function pick(dir=false){
  try{
   if(!native){document.getElementById(dir?'importDir':'importFile').click();return}
   if(!await flush())return
   await importRows(await call('workspaceOpen',{directory:dir}),dir)
  }catch(e){report(e)}
 }
 return {set,mark,prepare,plan,sync,link,menu,mkdir,pick,importRows,folders,lookup,error,get root(){return state.root}}
}
