/** True if the person changed this attribute: they wrote in the field, or opened the element. */
export function isOfPerson(name: string, element: Element): boolean {
  if (name === 'open') return true

  if (element instanceof HTMLInputElement) {
    return (name === 'value' && element.value !== element.defaultValue) || (name === 'checked' && element.checked !== element.defaultChecked)
  }

  if (element instanceof HTMLOptionElement) return name === 'selected' && isChosen(element.closest('select'))

  return element instanceof HTMLTextAreaElement && name === 'value' && element.value !== element.defaultValue
}

/** A list without a default shows its first option. */
function isChosen(list: HTMLSelectElement | null): boolean {
  if (!list) return false

  const options = [...list.options]

  if (list.multiple) return options.some(option => option.selected !== isDefault(option))

  return list.selectedIndex !== Math.max(0, options.findLastIndex(isDefault))
}

const isDefault = (option: HTMLOptionElement) => option.hasAttribute('selected')
