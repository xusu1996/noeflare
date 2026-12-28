import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { dialog, closeDialog, el, button, toast } from './ui.js'

export async function openMoveToSpaceDialog(work) {
  if (!work) return
  const available = (noe.spaces || []).filter(s => s.available !== false)
  if (available.length <= 1) { toast('当前只有一个文件夹，可在作品库顶栏添加更多文件夹'); return }
  const currentSpaceId = work.hlink?.spaceId || work.spaceId || work.hspace || noe.space?.id

  const box = el('div', null, 'topicForm')
  box.append(el('div', `选择《${d.name(work)}》要移入的文件夹：`, 'topicSummary'))
  const list = el('div', null, 'topicChoices')
  let selected = currentSpaceId
  const syncActive = () => {
    for (const b of list.children) b.setAttribute('aria-pressed', String(b.dataset.value === selected))
  }
  const defId = noe.getDefaultSpace?.()?.id
  for (const sp of available) {
    const label = sp.name + (sp.id === defId ? ' · 默认' : '')
    const b = button(label, () => { selected = sp.id; syncActive() })
    b.dataset.value = sp.id
    list.append(b)
  }
  syncActive()
  box.append(list)
  box.append(el('small', '移动后，本地磁盘 .md 文件将同步移至目标文件夹。'))

  if (!await dialog('移动到文件夹', box, '移动')) return
  if (!selected || selected === currentSpaceId) return
  await noe.moveWorkToSpace(work, selected)
}

export async function openAssignTopicDialog(x, groups = []) {
  const current = x.topic || ''
  const form = el('div', null, 'topicForm')
  form.append(el('div', d.name(x), 'topicSummary'))
  const field = el('input')
  field.value = current
  field.type = 'text'
  field.maxLength = 48
  field.placeholder = '输入新选题标签，或点击已有标签'
  field.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      closeDialog('ok')
    }
  }
  form.append(field)
  const choices = el('div', null, 'topicChoices')
  const choose = (t, label) => {
    const b = button(label, () => { field.value = t; paint(); field.focus() })
    b.dataset.value = t
    choices.append(b)
  }
  const paint = () => {
    for (const b of choices.children) b.setAttribute('aria-pressed', String(b.dataset.value === field.value.trim()))
  }
  if (current) choose('', '移除标签')
  for (const t of groups) choose(t, '#' + t)
  field.oninput = paint
  paint()
  if (choices.childElementCount) form.append(choices)
  form.append(el('small', '选题标签仅用于分类筛选，不会移动你的本地磁盘文件；当所有文章移除某标签后会自动消失。'))
  const done = dialog('打标签', form, '保存')
  field.focus(); field.select()
  if (!await done) return
  const next = field.value.trim()
  if (next === current) return
  if (await d.assignTopic(x, next) !== false) toast(next ? `已标记 #${next}` : '已移除选题标签')
}
