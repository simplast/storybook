import { parser } from '@lezer/html';

import { createLanguage } from './reader.ts';
import type { CodeDialect, CodeLanguage } from './types.ts';

type HtmlDialect = Extract<CodeDialect, { grammar: 'html' }>;

const TEXT = ['Text', 'EntityReference', 'CharacterReference', 'InvalidEntity'];

// Where the string ends that the quote at `from` opens, or nothing for one that does not end.
function endOfString(text: string, from: number): number | undefined {
  for (let at = from + 1; at < text.length; at++) {
    if (text[at] === '\\') {
      at++;
    } else if (text[at] === text[from]) {
      return at + 1;
    } else if (text[from] === '`' && text.startsWith('${', at)) {
      const end = endOfBraces(text, at + 1);
      if (end === undefined) {
        return undefined;
      }
      at = end - 1;
    }
  }
  return undefined;
}

// Where the code ends that the brace at `from` opens: after the brace that matches it. A brace in
// a string is text.
function endOfBraces(text: string, from: number): number | undefined {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    if (text[at] === '{') {
      depth++;
    } else if (text[at] === '}') {
      depth--;
      if (depth === 0) {
        return at + 1;
      }
    } else if (`'"\``.includes(text[at])) {
      const end = endOfString(text, at);
      if (end === undefined) {
        return undefined;
      }
      at = end - 1;
    }
  }
  return undefined;
}

// Where `text` holds code: from each `open` to the brace that matches its first one, where that
// is the end of a `close`.
function codeIn(text: string, [open, close]: readonly [string, string], offset = 0) {
  const ranges: { from: number; to: number }[] = [];
  let from = text.indexOf(open);
  while (from !== -1) {
    const to = endOfBraces(text, text.indexOf('{', from));
    const code = to !== undefined && text.endsWith(close, to);
    if (code) {
      ranges.push({ from: offset + from, to: offset + to });
    }
    from = text.indexOf(open, code ? to : from + 1);
  }
  return ranges;
}

// The parser of CodeMirror's `htmlLanguage`, so the reader and the editor read markup alike.
export function html(dialect: HtmlDialect): CodeLanguage {
  const markup = dialect.selfClosing ? parser.configure({ dialect: 'selfClosing' }) : parser;
  const brackets = dialect.code;
  // Code is masked for the parser, which would read a `>` or a quote in it as markup. It keeps its
  // length, so every node is where it is in the code.
  const mask = (code: string) =>
    brackets
      ? codeIn(code, brackets).reduce(
          (text, { from, to }) => text.slice(0, from) + '_'.repeat(to - from) + text.slice(to),
          code
        )
      : code;
  return createLanguage(
    {
      parse: (code) => markup.parse(mask(code)),
      tags: ['OpenTag', 'SelfClosingTag'],
      names: ['TagName'],
      attribute: 'Attribute',
      end: 'EndTag',
      selfClosingEnd: 'SelfClosingEndTag',
      closeTag: 'CloseTag',
      codeIn: (content, code) => {
        const from = content[0]?.from ?? 0;
        const text = code.slice(from, content.at(-1)?.to ?? 0);
        if (
          !content.every(({ name }) => TEXT.includes(name)) ||
          (dialect.blocks && text.search(dialect.blocks) !== -1)
        ) {
          return undefined;
        }
        return brackets ? codeIn(text, brackets, from) : [];
      },
      brackets: brackets ?? ['', ''],
    },
    dialect
  );
}
