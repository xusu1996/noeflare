export const $ = s => document.querySelector(s)
export const all = s => [...document.querySelectorAll(s)]
export function el(tag,text,cls){
 const n=document.createElement(tag)
 if(text!=null)n.textContent=text
 if(cls)n.className=cls
 return n
}
let timer
export function toast(msg){
 if(!msg)return
 const node=$('#toast')
 node.textContent=msg
 node.classList.add('show')
 clearTimeout(timer)
 timer=setTimeout(()=>node.classList.remove('show'),2600)
}
export const report=e=>toast(e?.message||String(e))
export function run(fn){try{Promise.resolve(fn()).catch(report)}catch(e){report(e)}}
export function action(node,fn){node.onclick=e=>run(()=>fn(e))}
export function button(label,fn,cls){
 const b=el('button',label,cls)
 action(b,fn)
 return b
}
export function place(node,rect,right=false){
 const pad=9
 node.hidden=false
 let {width,height}=node.getBoundingClientRect()
 const x=right?rect.right-width:rect.left
 const y=rect.bottom+6+height>innerHeight-pad && rect.top>innerHeight-rect.bottom?rect.top-height-6:rect.bottom+6
 node.style.left=Math.max(pad,Math.min(innerWidth-width-pad,x))+'px'
 node.style.top=Math.max(pad,Math.min(innerHeight-height-pad,y))+'px'
}
const menu=$('#menu')
export function closeMenu(){menu.hidden=true;menu.replaceChildren();menu.dataset.mode=''}
export function openMenu(anchor,rows,right=false,mode='menu'){
 closeMenu()
 menu.dataset.mode=mode
 for(const row of rows){
  if(!row){menu.append(el('hr'));continue}
  if(typeof row==='string'){menu.append(el('div',row,'group')); continue}
  const [label,fn,detail,cls]=row
  const b=button(null,()=>{closeMenu();return fn?.()},cls)
  b.append(el('span',label))
  if(detail)b.append(el('small',detail))
  b.title=label;b.disabled=!fn
  b.onmousedown=e=>e.preventDefault()
  menu.append(b)
 }
 place(menu,anchor.getBoundingClientRect?.()??anchor,right)
}
document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))closeMenu()},true)
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!menu.hidden){closeMenu();e.preventDefault();e.stopPropagation()}
},true)
window.addEventListener('resize',closeMenu)
export function dialog(title,content,ok='确定',initial){
 return new Promise(resolve=>{
  const d=$('#dialog')
  d.replaceChildren(el('h2',title))
  const field=initial!=null?el('input'):null
  if(content)d.append(typeof content==='string'?el('p',content):content)
  if(field){field.value=initial;d.append(field)}
  const bar=el('div',null,'actions')
  bar.append(button('取消',()=>d.close('cancel'),'soft'),button(ok,()=>d.close('ok'),'primary'))
  d.append(bar)
  d.returnValue=''
  d.onclose=()=>resolve(d.returnValue==='ok'?(field?field.value:true):null)
  d.showModal()
  if(field){field.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')d.close('ok')}; field.select()}
 })
}
