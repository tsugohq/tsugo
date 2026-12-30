/** The language of the app for a value such as "pt-BR": the same one, or another one of the same family. */
export function closestLanguage(languages: string[], value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined

  const wanted = value.trim().toLowerCase()
  const family = wanted.split('-')[0]

  return languages.find(name => name.toLowerCase() === wanted) ?? languages.find(name => name.toLowerCase() === family) ?? languages.find(name => name.toLowerCase().split('-')[0] === family)
}

/** Reads the languages of the browser, the best one first: "pt-BR,pt;q=0.9,en;q=0.8". */
export function languageOfBrowser(languages: string[], header: string | null): string | undefined {
  const wanted = (header ?? '')
    .split(',')
    .map(part => {
      const [name = '', quality] = part.split(';').map(text => text.trim())

      return { name, quality: quality?.startsWith('q=') ? Number(quality.slice(2)) : 1 }
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality)

  for (const { name } of wanted) {
    const found = closestLanguage(languages, name)

    if (found) return found
  }
}
