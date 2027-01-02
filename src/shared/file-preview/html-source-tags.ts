// The parser skips raw text; markup in a script, style or textarea isn't a nested tag.
const TEXT_ELEMENTS = /^<(script|style|textarea|title|xmp|noembed|noframes)[\s/>]/i

function tagEnd(html: string, start: number): number {
  for (let at = start + 1; at < html.length; at += 1) {
    const char = html[at]
    if (char === '>') {
      return at
    }
    if (char === '"' || char === "'") {
      at = html.indexOf(char, at + 1)
      if (at === -1) {
        return -1
      }
    }
  }
  return -1
}

/** Preserve source offsets so a preview can replace individual URLs without reserializing the page. */
export function* htmlSourceTags(html: string) {
  let at = html.indexOf('<')
  while (at !== -1) {
    if (html.startsWith('<!--', at)) {
      const close = html.indexOf('-->', at + 4)
      at = close === -1 ? -1 : html.indexOf('<', close + 3)
      continue
    }
    if (!/[A-Za-z]/.test(html.charAt(at + 1))) {
      at = html.indexOf('<', at + 1)
      continue
    }
    const end = tagEnd(html, at)
    if (end === -1) {
      return
    }
    const bodyStart = end + 1
    const tag = html.slice(at, bodyStart)
    const element = TEXT_ELEMENTS.exec(tag)?.[1].toLowerCase()
    let next = bodyStart
    let bodyEnd = bodyStart
    if (element) {
      const closing = new RegExp(`</${element}\\s*>`, 'gi')
      closing.lastIndex = bodyStart
      const close = closing.exec(html)
      bodyEnd = close?.index ?? html.length
      next = close ? closing.lastIndex : html.length
    }
    yield { tag, at, element, bodyStart, bodyEnd }
    at = html.indexOf('<', next)
  }
}
