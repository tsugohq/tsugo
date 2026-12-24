/** The names that a person probably wanted. Empty when nothing is near. */
export function closest(name: string, names: Iterable<string>): string[] {
  const limit = name.length < 3 ? 0 : Math.min(Math.max(1, Math.floor(name.length / 3)), 3)

  const near = [...new Set(names)]
    .map(other => ({ other, distance: distanceOf(name.toLowerCase(), other.toLowerCase()) }))
    .filter(({ distance }) => distance <= limit)

  const best = Math.min(...near.map(({ distance }) => distance))

  return near.filter(({ distance }) => distance === best).map(({ other }) => other).sort()
}

/** The line below an error, or nothing. A long list helps nobody. */
export function didYouMean(names: string[]): string {
  if (!names.length || names.length > 3) return ''

  return `\n    Did you mean ${names.join(' or ')}?`
}

/** How many letters are different. Two letters in the wrong order are one mistake. */
function distanceOf(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, column) => column)]

  for (let i = 1; i <= a.length; i++) {
    const row = [i]

    for (let j = 1; j <= b.length; j++) {
      const isSame = a[i - 1] === b[j - 1]
      const isSwapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]

      row.push(Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + (isSame ? 0 : 1), isSwapped ? rows[i - 2]![j - 2]! + 1 : Infinity))
    }

    rows.push(row)
  }

  return rows[a.length]![b.length]!
}
