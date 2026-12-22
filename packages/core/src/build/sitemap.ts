export function sitemap(url: string, pages: string[]): string {
  const items = pages.map(path => `  <url><loc>${Bun.escapeHTML(url + path).replaceAll('&#x27;', '&apos;')}</loc></url>`)

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</urlset>\n`
}

export function robots(url: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${url}/sitemap.xml\n`
}
