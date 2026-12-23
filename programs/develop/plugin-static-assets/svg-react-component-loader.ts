const ROOT = /<svg\b([^>]*?)(\/?)>([\s\S]*)$/i
const ATTRIBUTE = /([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&'
}

const decoded = (value: string) =>
  value.replace(/&(?:quot|apos|lt|gt|amp);/g, (entity) => ENTITIES[entity])

const camel = (name: string) =>
  name.replace(/[-:]([a-z])/gi, (_, letter: string) => letter.toUpperCase())

// React takes a style as an object and names an attribute in camel case,
// except the data- and aria- ones, which it passes on as written.
function propOf(name: string, value: string): [string, unknown] {
  if (name === 'class') return ['className', value]

  if (name === 'style') {
    const style: Record<string, string> = {}

    for (const rule of value.split(';')) {
      const at = rule.indexOf(':')
      if (at < 1) continue

      const property = rule.slice(0, at).trim()

      style[property.startsWith('--') ? property : camel(property)] = rule
        .slice(at + 1)
        .trim()
    }

    return ['style', style]
  }

  return [/^(?:data|aria)-/i.test(name) ? name : camel(name), value]
}

export function svgParts(
  source: string
): {props: Record<string, unknown>; inner: string} | undefined {
  // Removing one comment can join the halves of another, so read it again.
  let markup = source

  for (let before = ''; before !== markup; ) {
    before = markup
    markup = markup.replace(
      /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi,
      ''
    )
  }

  const root = ROOT.exec(markup)
  if (!root) return undefined

  const props: Record<string, unknown> = {}

  for (const [, name, double, single] of root[1].matchAll(ATTRIBUTE)) {
    const [prop, value] = propOf(name, decoded(double ?? single ?? ''))

    props[prop] = value
  }

  const end = root[3].lastIndexOf('</svg')

  return {props, inner: root[2] || end < 0 ? '' : root[3].slice(0, end).trim()}
}

// `import Icon from './icon.svg?react'` asks for a component. The drawing
// goes in as markup, so nothing in it has to be turned into elements.
export default function svgReactComponentLoader(source: string): string {
  const parts = svgParts(source)

  if (!parts) {
    throw new Error(
      'An SVG imported with ?react has to hold an <svg> element, and this file has none.'
    )
  }

  return [
    "import {createElement, forwardRef} from 'react'",
    `const svgProps = ${JSON.stringify(parts.props)}`,
    `const svgMarkup = {__html: ${JSON.stringify(parts.inner)}}`,
    'const SvgComponent = forwardRef(function SvgComponent({children, ...props}, ref) {',
    "  return createElement('svg', {...svgProps, ...props, ref, dangerouslySetInnerHTML: svgMarkup})",
    '})',
    'export default SvgComponent',
    'export {SvgComponent as ReactComponent}',
    ''
  ].join('\n')
}
