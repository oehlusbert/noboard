const line = s => s.replace(/[\r\n\t\u2028\u2029]+/g, ' ')

function button(label, action, name = label) {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  b.setAttribute('aria-label', name)
  b.onclick = action
  return b
}

export function createDoubt(element, { onAccept, onChange } = {}) {
  const panel = document.createElement('div')
  panel.className = 'doubt'
  panel.setAttribute('role', 'group')
  panel.setAttribute('aria-label', 'Review sentence')
  panel.innerHTML = `
    <div class="doubt-line"></div>
    <div class="doubt-tools">
      <div class="doubt-options" role="group"></div>
      <div class="group"></div>
    </div>`
  const sentence = panel.firstElementChild
  const options = panel.querySelector('.doubt-options')
  const actions = panel.querySelector('.group')
  let parts = [], active, editor
  const text = () => line(editor ? editor.value : parts.map(p => p.text).filter(Boolean).join(' ')).trim()
  const accept = button('Accept', () => { if (text()) onAccept?.(text()) }, 'Accept sentence')
  accept.className = 'doubt-accept'
  const edit = button('Edit', () => {
    const value = text()
    editor = document.createElement('textarea')
    editor.value = value
    editor.setAttribute('aria-label', 'Edit sentence')
    editor.oninput = () => {
      accept.disabled = !text()
      onChange?.(text())
    }
    editor.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.preventDefault() }
    sentence.replaceChildren(editor)
    options.replaceChildren()
    actions.replaceChildren(accept)
    editor.focus()
  }, 'Edit sentence')

  function resolve(value) {
    const before = text()
    active.text = line(value).trim()
    active.sure = true
    render()
    const next = active?.button ?? edit
    next.focus()
    if (text() !== before) onChange?.(text())
  }

  function select(part) {
    active?.button.classList.remove('current')
    active = part
    options.replaceChildren()
    if (!part) return
    part.button.classList.add('current')
    options.setAttribute('aria-label', part.gap ? 'Something may be missing here' : 'Choices for ' + part.text)
    if (part.gap) {
      const field = document.createElement('input')
      field.value = part.text
      field.placeholder = 'Add missing words'
      field.setAttribute('aria-label', field.placeholder)
      const add = button('Add', () => resolve(field.value))
      add.disabled = !part.text
      field.oninput = () => {
        part.text = line(field.value).trim()
        part.button.textContent = part.text || '+'
        add.disabled = !part.text
        onChange?.(text())
      }
      field.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.preventDefault() }
      if (part.hint) options.append(button(part.hint, () => resolve(part.hint), 'Add ' + part.hint))
      options.append(field, add, button('Skip', () => resolve(''), 'Nothing is missing'))
    } else {
      for (const word of part.choices.slice(0, 3))
        options.append(button(word, () => resolve(word), 'Replace ' + part.text + ' with ' + word))
      options.append(button('Keep', () => resolve(part.text), 'Keep ' + part.text))
    }
  }

  function render() {
    sentence.replaceChildren()
    for (const part of parts) {
      if (part.sure && !part.text) continue
      if (sentence.hasChildNodes()) sentence.append(' ')
      if (part.sure) sentence.append(part.text)
      else {
        const name = part.gap ? 'Something may be missing here' : 'Check ' + part.text
        part.button = button(part.text || '+', () => {
          select(part)
          options.firstElementChild.focus()
        }, name)
        part.button.title = name
        sentence.append(part.button)
      }
    }
    select(parts.find(p => !p.sure))
    accept.disabled = !text()
    actions.replaceChildren(edit, accept)
  }

  function clear() {
    panel.remove()
    parts = []
    editor = active = null
    sentence.replaceChildren()
    options.replaceChildren()
  }

  function show({ words, gaps = [] }) {
    clear()
    const gap = i => { const g = gaps.find(g => g.after === i); if (g) parts.push({ text: '', gap: true, hint: g.words }) }
    gap(-1)
    words.forEach((word, i) => { parts.push({ ...word }); gap(i) })
    render()
    element.append(panel)
  }

  return { show, text, clear }
}
