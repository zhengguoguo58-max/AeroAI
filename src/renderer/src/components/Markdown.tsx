import type { ReactNode } from 'react'
import CopyButton from './CopyButton'
import './Markdown.css'

interface MarkdownProps {
  text: string
  /** 生成中，在最后一段末尾补一个闪烁光标 */
  caret?: boolean
}

type Block =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'paragraph'; text: string }

const LIST_PATTERN = /^\s*([-*+]|\d+[.)])\s+(.*)$/
const BLOCK_START = /^\s*(```|#{1,6}\s|>|([-*+]|\d+[.)])\s)/

// 轻量 Markdown：只做标题、列表、引用、代码块、行内代码/加粗/斜体/链接
function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    const fence = line.match(/^\s*```(.*)$/)
    if (fence) {
      const lang = fence[1].trim()
      const buffer: string[] = []
      index += 1
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        buffer.push(lines[index])
        index += 1
      }
      index += 1
      blocks.push({ kind: 'code', lang, code: buffer.join('\n') })
      continue
    }

    if (!line.trim()) {
      index += 1
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] })
      index += 1
      continue
    }

    if (/^\s*>\s?/.test(line)) {
      const buffer: string[] = []
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        buffer.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      blocks.push({ kind: 'quote', text: buffer.join('\n') })
      continue
    }

    const listMatch = line.match(LIST_PATTERN)
    if (listMatch) {
      const ordered = /\d/.test(listMatch[1])
      const items: string[] = []
      while (index < lines.length) {
        const item = lines[index].match(LIST_PATTERN)
        if (!item) break
        items.push(item[2])
        index += 1
      }
      blocks.push({ kind: 'list', ordered, items })
      continue
    }

    const buffer: string[] = []
    while (index < lines.length && lines[index].trim() && !BLOCK_START.test(lines[index])) {
      buffer.push(lines[index])
      index += 1
    }
    if (buffer.length === 0) {
      buffer.push(lines[index])
      index += 1
    }
    blocks.push({ kind: 'paragraph', text: buffer.join('\n') })
  }

  return blocks
}

const INLINE_PATTERN = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\([^)\n]+\))/g

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let tokenIndex = 0
  let match: RegExpExecArray | null

  INLINE_PATTERN.lastIndex = 0
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    tokenIndex += 1
    const token = match[0]
    const key = `${keyPrefix}-${tokenIndex}`

    if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="markdown__inline-code">
          {token.slice(1, -1)}
        </code>
      )
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('[')) {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
      nodes.push(
        <span key={key} className="markdown__link" title={link?.[2]}>
          {link?.[1] ?? token}
        </span>
      )
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>)
    }

    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

function Markdown({ text, caret = false }: MarkdownProps): React.JSX.Element {
  const blocks = parseBlocks(text)

  return (
    <div className="markdown">
      {blocks.length === 0 && caret ? <span className="message__caret" /> : null}

      {blocks.map((block, index) => {
        const isLast = index === blocks.length - 1
        const withCaret = caret && isLast
        const key = `md-${index}`

        if (block.kind === 'code') {
          return (
            <div key={key} className="markdown__code">
              <div className="markdown__code-head">
                <span className="markdown__code-lang">{block.lang || '代码'}</span>
                <CopyButton text={block.code} label="复制代码" />
              </div>
              <pre className="markdown__code-pre">
                <code>{block.code}</code>
              </pre>
              {withCaret ? <span className="message__caret" /> : null}
            </div>
          )
        }

        if (block.kind === 'heading') {
          const Heading = `h${Math.min(block.level, 3)}` as 'h1' | 'h2' | 'h3'
          return (
            <Heading key={key} className="markdown__heading">
              {renderInline(block.text, key)}
              {withCaret ? <span className="message__caret" /> : null}
            </Heading>
          )
        }

        if (block.kind === 'list') {
          const items = block.items.map((item, itemIndex) => {
            const itemKey = `${key}-${itemIndex}`
            return <li key={itemKey}>{renderInline(item, itemKey)}</li>
          })
          return (
            <div key={key} className="markdown__list-wrap">
              {block.ordered ? (
                <ol className="markdown__list">{items}</ol>
              ) : (
                <ul className="markdown__list">{items}</ul>
              )}
              {withCaret ? <span className="message__caret" /> : null}
            </div>
          )
        }

        if (block.kind === 'quote') {
          return (
            <blockquote key={key} className="markdown__quote-wrap">
              <span className="markdown__quote">{renderInline(block.text, key)}</span>
              {withCaret ? <span className="message__caret" /> : null}
            </blockquote>
          )
        }

        return (
          <p key={key} className="markdown__paragraph">
            {renderInline(block.text, key)}
            {withCaret ? <span className="message__caret" /> : null}
          </p>
        )
      })}
    </div>
  )
}

export default Markdown
