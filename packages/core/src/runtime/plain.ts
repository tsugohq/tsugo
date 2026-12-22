/** Stops a value that JSON would lose or change, such as a function, a Date or JSX. */
export function assertPlain(value: unknown, path: string): void {
  if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean') return

  if (typeof value === 'number' && Number.isFinite(value)) return

  if (Array.isArray(value)) return value.forEach((item, i) => assertPlain(item ?? null, `${path}[${i}]`))

  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value)) && !('$$typeof' in value)) {
    return Object.entries(value).forEach(([key, item]) => assertPlain(item, `${path}.${key}`))
  }

  throw new Error(`${path} is ${nameOf(value)}. An island receives only plain data: text, numbers, booleans, lists and objects.`)
}

function nameOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) return typeof value === 'number' ? String(value) : `a ${typeof value}`

  return '$$typeof' in value ? 'JSX' : `a ${value.constructor.name}`
}
