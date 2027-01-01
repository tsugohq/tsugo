/** The few drawings that the browser also needs. The other icons stay on the server. */
const GLYPHS = {
  search: 'm21 21-4.34-4.34M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16',
  menu: 'M4 6h16M4 12h16M4 18h16',
  text: 'M21 5H3M15 12H3M17 19H3',
  check: 'M20 6 9 17l-5-5',
  copy: 'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
  chevron: 'm9 18 6-6-6-6',
  out: 'M7 17 17 7M8 7h9v9',
  filter: 'M3 6h18M7 12h10M10 18h4',
  file: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l6 6v12a2 2 0 0 1-2 2ZM14 2v6h6M16 13H8M16 17H8',
  pencil: 'M12 20h9M16.4 3.6a2 2 0 0 1 2.9 0l1.1 1.1a2 2 0 0 1 0 2.9L8 20l-5 1 1-5Z',
  spark: 'M12 3l1.9 5.6a2 2 0 0 0 1.3 1.3L21 12l-5.8 2.1a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.6a2 2 0 0 0-1.3-1.3L3 12l5.8-2.1a2 2 0 0 0 1.3-1.3Z',
  play: 'M7 4.5v15l12-7.5Z',
  close: 'M18 6 6 18M6 6l12 12',
  mode: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 3v18M12 8l4.5-4M12 13l8-6.5M12 18l8.5-7',
} as const

export function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return (
    <svg className="docs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name]} />
    </svg>
  )
}
