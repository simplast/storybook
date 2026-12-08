import type { SyntaxNode, Tree } from '@lezer/common';

import type { CodeDialect, CodeElement, CodeLanguage, CodeValue } from './types.ts';
import { childrenOf, decodeEntities, readExpression } from './values.ts';

type Range = { from: number; to: number };

// What the reader asks of a grammar: the tree of code, and what its nodes are called.
export interface Syntax {
  parse(code: string): Tree;
  // The tags that open an element, and what one holds: its name, its attributes, and the `>` or
  // `/>` it ends with.
  tags: string[];
  names: string[];
  attribute: string;
  end: string;
  selfClosingEnd: string;
  closeTag: string;
  // Where the content of an element holds code, or nothing where it holds more than text and code.
  codeIn(content: SyntaxNode[], code: string): Range[] | undefined;
  // What code in content stands between.
  brackets: readonly [open: string, close: string];
}

// Text as it reads between tags: its lines without the room around them.
const inline = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');

export function createLanguage(syntax: Syntax, dialect: CodeDialect): CodeLanguage {
  const isTag = (node: SyntaxNode) => syntax.tags.includes(node.name);

  const nameOf = (tag: SyntaxNode, code: string) => {
    const name = tag.firstChild?.nextSibling;
    return name && syntax.names.includes(name.name) ? code.slice(name.from, name.to) : undefined;
  };

  function tagAt(code: string, at: number) {
    const tree = syntax.parse(code);
    const tags = ([-1, 1] as const).flatMap((side) => {
      for (let node: SyntaxNode | null = tree.resolveInner(at, side); node; node = node.parent) {
        // An element is its tags and what is between them.
        const tag = isTag(node) ? node : node.firstChild;
        if (tag && isTag(tag) && nameOf(tag, code) !== undefined) {
          return [tag];
        }
      }
      return [];
    });
    // Of the element on either side of the place, the one inside the other.
    return tags.sort((a, b) => b.from - a.from)[0];
  }

  const attributesOf = (tag: SyntaxNode, code: string) =>
    childrenOf(tag)
      .filter((node) => node.name === syntax.attribute)
      .flatMap((node) => {
        const [name, , held] = childrenOf(node);
        if (!name || held?.type.isError) {
          return [];
        }
        const text = held && code.slice(held.from, held.to);
        const quoted = text !== undefined && /^["']/.test(text);
        const string = quoted ? decodeEntities(text.slice(1, -1)) : undefined;
        const reading = dialect.attribute(
          code.slice(name.from, name.to),
          quoted ? (string ?? text.slice(1, -1)) : text,
          quoted
        );
        if (!reading) {
          return [];
        }
        const given: CodeValue =
          quoted && string === undefined
            ? { code: text }
            : 'expression' in reading
              ? readExpression(reading.expression)
              : 'code' in reading
                ? { code: reading.code }
                : { value: reading.value };
        return [{ node, prop: reading.prop, given }];
      });

  function contentOf(tag: SyntaxNode, code: string) {
    const nodes: SyntaxNode[] = [];
    let node = tag.nextSibling;
    for (; node && node.name !== syntax.closeTag; node = node.nextSibling) {
      nodes.push(node);
    }
    // A tag that closes itself has no content, and neither has one whose closing tag is not there.
    if (!node) {
      return undefined;
    }
    const text = code.slice(tag.to, node.from);
    const trimmed = text.trim();
    const [open, close] = syntax.brackets;
    const pieces = syntax.codeIn(nodes, code);
    const string = pieces?.length === 0 ? decodeEntities(inline(text)) : undefined;
    const given: CodeValue | undefined =
      string !== undefined
        ? string === ''
          ? undefined
          : { value: string }
        : pieces?.length === 1 && pieces[0].to - pieces[0].from === trimmed.length
          ? readExpression(trimmed.slice(open.length, -close.length))
          : { code: trimmed };
    return { from: tag.to, to: node.from, text, given };
  }

  function elementOf(tag: SyntaxNode, code: string): CodeElement {
    const content = contentOf(tag, code);
    return {
      name: nameOf(tag, code)!,
      at: tag.from,
      props: Object.fromEntries([
        ...attributesOf(tag, code).map(({ prop, given }) => [prop, given]),
        ...(content?.given ? [['children', content.given]] : []),
      ]),
    };
  }

  // What the dialect prints, or nothing for a value its language has no code for.
  function printed(print: () => string) {
    try {
      return print();
    } catch (error) {
      // By name: a renderer may bundle its own copy of the error class.
      if (error instanceof Error && error.name === 'UnprintableArgError') {
        return undefined;
      }
      throw error;
    }
  }

  function attributeChange(tag: SyntaxNode, code: string, prop: string, value: unknown) {
    const attributes = attributesOf(tag, code);
    const attribute = attributes.find((written) => written.prop === prop)?.node;
    const insert = value === undefined ? '' : printed(() => dialect.printAttribute(prop, value));
    if (insert === undefined) {
      return undefined;
    }
    if (attribute) {
      return insert === ''
        ? // Out, with the room before it.
          { from: attribute.prevSibling!.to, to: attribute.to, insert }
        : { from: attribute.from, to: attribute.to, insert };
    }
    if (insert === '') {
      return undefined;
    }
    // After what the tag has last, set off as that is: on a line of its own where the tag has an
    // attribute a line.
    const end = tag.lastChild!;
    const ended = end.name === syntax.end || end.name === syntax.selfClosingEnd;
    const last = ended ? end.prevSibling! : end;
    const room = attributes.length > 0 ? code.slice(last.prevSibling!.to, last.from) : ' ';
    return { from: last.to, to: last.to, insert: `${room.includes('\n') ? room : ' '}${insert}` };
  }

  function contentChange(tag: SyntaxNode, code: string, value: unknown) {
    const insert = value === undefined ? '' : printed(() => dialect.printChildren(value));
    if (insert === undefined) {
      return undefined;
    }
    const content = contentOf(tag, code);
    if (content) {
      // Elements and code between the tags are not a value to write over.
      if (content.given && 'code' in content.given) {
        return undefined;
      }
      // The room around the content stays: it is how the code is laid out.
      const { text } = content;
      const from = content.from + text.length - text.trimStart().length;
      const to = content.to - (text.length - text.trimEnd().length);
      return { from, to: Math.max(from, to), insert };
    }
    // A tag that closes itself gets a closing tag, once there is something to close around.
    const end = tag.lastChild!;
    if (end.name !== syntax.selfClosingEnd || insert === '') {
      return undefined;
    }
    return {
      from: end.prevSibling!.to,
      to: end.to,
      insert: `>${insert}</${nameOf(tag, code)}>`,
    };
  }

  return {
    elementAt(code, at) {
      const tag = tagAt(code, at);
      return tag && elementOf(tag, code);
    },
    firstElement(code, name) {
      const tags: SyntaxNode[] = [];
      syntax.parse(code).iterate({
        enter: ({ node }) => {
          if (isTag(node) && nameOf(node, code) !== undefined) {
            tags.push(node);
          }
        },
      });
      const tag = tags.find((tag) => nameOf(tag, code) === name) ?? tags[0];
      return tag && elementOf(tag, code);
    },
    withProp(code, at, prop, value) {
      const tag = tagAt(code, at);
      const change =
        tag &&
        (prop === 'children'
          ? contentChange(tag, code, value)
          : attributeChange(tag, code, prop, value));
      return change && code.slice(0, change.from) + change.insert + code.slice(change.to);
    },
  };
}
