import { describe, expect, it } from 'vitest';

import { UnprintableArgError } from '../docs-tools/snippetTemplate.ts';
import { type CodeDialect, codeLanguage, getCodeDialect, registerCodeDialect } from './index.ts';

const attribute: CodeDialect['attribute'] = (name, value, quoted) => {
  if (value === undefined) {
    return { prop: name, value: true };
  }
  return !quoted && value.startsWith('{')
    ? { prop: name, expression: value.slice(1, -1) }
    : { prop: name, value };
};

const printers: Pick<CodeDialect, 'printAttribute' | 'printChildren'> = {
  printAttribute: (prop, value) => {
    if (typeof value === 'function') {
      throw new UnprintableArgError(prop);
    }
    return value === false ? '' : value === true ? prop : `${prop}="${String(value)}"`;
  },
  printChildren: (value) => String(value),
};

const html = await codeLanguage({ grammar: 'html', attribute, ...printers });
const template = await codeLanguage({
  grammar: 'html',
  selfClosing: true,
  code: ['{', '}'],
  attribute,
  ...printers,
});
const jsx = await codeLanguage({ grammar: 'jsx', attribute, ...printers });

// `|` marks the place in the code that is read or written.
const at = (code: string) => [code.replace('|', ''), code.indexOf('|')] as const;

describe('an expression', () => {
  const read = (expression: string) => jsx.elementAt(`<A a={${expression}} />`, 1)?.props.a;

  it.each([
    ['3', 3],
    ['-1.5', -1.5],
    ['1_000', 1000],
    ['0x10', 16],
    ['(-3)', -3],
    ['true', true],
    ['null', null],
    [`'it\\'s'`, "it's"],
    [`"a\\n\\u00e9\\u{1F600}\\x41\\q"`, 'a\né😀Aq'],
    [`[1, 'a', [true]]`, [1, 'a', [true]]],
    [`{ a: 1, 'b-c': { d: null }, 2: [] }`, { a: 1, 'b-c': { d: null }, 2: [] }],
  ])('%s is read as the value it writes out', (expression, value) => {
    expect(read(expression)).toEqual({ value });
  });

  it('undefined is read as no value', () => {
    expect(read('undefined')).toStrictEqual({ value: undefined });
  });

  it.each([
    'x',
    'fn()',
    '() => 1',
    '1 + 1',
    '10n',
    '`a${b}`',
    '[1, , 2]',
    '{ ...x }',
    '{ a }',
    '{ [k]: 1 }',
    '{ __proto__: null }',
    '{ a() {} }',
    '1, 2',
    `'a' as const`,
    '3 /* three */',
    `"\\u{110000}"`,
  ])('%s is its code', (expression) => {
    expect(read(expression)).toEqual({ code: expression });
  });
});

describe('an element of markup', () => {
  it('is read with the attributes its tag has, and the text between its tags', () => {
    const [code, place] = at(
      '<my-button label="a &amp; b" disabled count=3>\n  Sa|ve\n</my-button>'
    );
    expect(html.elementAt(code, place)).toEqual({
      name: 'my-button',
      at: 0,
      props: {
        label: { value: 'a & b' },
        disabled: { value: true },
        count: { value: '3' },
        children: { value: 'Save' },
      },
    });
  });

  it('is its code where it has a character reference that is not read', () => {
    const [code, place] = at('<p| title="caf&eacute;">caf&eacute; &#233; &#x1F600;</p>');
    expect(html.elementAt(code, place)?.props).toEqual({
      title: { code: '"caf&eacute;"' },
      children: { code: 'caf&eacute; &#233; &#x1F600;' },
    });
    expect(html.elementAt('<p>&#233; &#x1F600; &nbsp;</p>', 1)?.props.children).toEqual({
      value: 'é 😀  ',
    });
  });

  it('holds what follows it where `/>` does not close a tag', () => {
    expect(html.elementAt(...at('<my-a /><my-b>|</my-b>'))?.name).toBe('my-b');
    expect(html.elementAt('<my-a /><my-b></my-b>', 1)?.props).toEqual({});
    expect(html.withProp('<my-a /><my-b></my-b>', 1, 'children', 'x')).toBeUndefined();
  });

  it('ends where `/>` closes its tag', () => {
    const code = '<A /><B></B>';
    expect(template.firstElement(code, 'B')?.at).toBe(5);
    expect(template.withProp(code, 1, 'children', 'x')).toBe('<A>x</A><B></B>');
  });

  it('gets its children after the room it has between its tags', () => {
    expect(template.withProp('<A>\n</A>', 1, 'children', 'x')).toBe('<A>\nx</A>');
  });

  it('has no children to write where it has no closing tag', () => {
    expect(html.withProp('<input disabled>', 1, 'children', 'x')).toBeUndefined();
    expect(html.withProp('<p>one<p>two</p>', 1, 'children', 'x')).toBeUndefined();
    expect(html.withProp('<p>one<p>two</p>', 1, 'lang', 'en')).toBe('<p lang="en">one<p>two</p>');
  });

  it('is written in a tag that is not closed yet', () => {
    expect(html.withProp('<my-a label="x"', 1, 'size', 'sm')).toBe('<my-a label="x" size="sm"');
  });

  it('leaves out an attribute its language has none for', () => {
    expect(html.withProp('<my-a disabled label="x">', 1, 'disabled', false)).toBe(
      '<my-a label="x">'
    );
    expect(html.withProp('<my-a>', 1, 'disabled', false)).toBeUndefined();
  });

  it('is not written with a value its language has no code for', () => {
    expect(html.withProp('<my-a>', 1, 'onclick', () => {})).toBeUndefined();
  });

  it('passes on what goes wrong in a printer', () => {
    const broken = codeLanguage({
      grammar: 'html',
      attribute,
      ...printers,
      printAttribute: () => {
        throw new TypeError('broken');
      },
    });
    return expect(
      broken.then((language) => language.withProp('<my-a>', 1, 'size', 'sm'))
    ).rejects.toThrow('broken');
  });
});

describe('code in markup', () => {
  it('is not read as markup, whatever it holds', () => {
    const code = `<A on={() => a > b} class="x {y ? "a" : '>'}" data={{ a: '}' }} {...rest}>{#if a > b}<B />{/if}</A>`;
    expect(template.elementAt(code, 1)).toEqual({
      name: 'A',
      at: 0,
      props: {
        on: { code: '() => a > b' },
        class: { value: `x {y ? "a" : '>'}` },
        data: { value: { a: '}' } },
        '{...rest}': { value: true },
        children: { code: '{#if a > b}<B />{/if}' },
      },
    });
    expect(template.firstElement(code, 'B')?.at).toBe(code.indexOf('<B'));
  });

  it('is the value between the tags where it is all there is', () => {
    expect(template.elementAt('<A>\n  {"a < b"}\n</A>', 1)?.props.children).toEqual({
      value: 'a < b',
    });
    expect(template.elementAt('<A>{name}</A>', 1)?.props.children).toEqual({ code: 'name' });
    expect(template.elementAt('<A>Hello {name}</A>', 1)?.props.children).toEqual({
      code: 'Hello {name}',
    });
    expect(template.withProp('<A>{"a < b"}</A>', 1, 'children', 'c')).toBe('<A>c</A>');
  });

  it('is text where a brace has no match', () => {
    expect(template.elementAt('<A label="a { b">x</A>', 1)?.props).toEqual({
      label: { value: 'a { b' },
      children: { value: 'x' },
    });
  });

  it('is text in a language that has none', () => {
    expect(html.elementAt('<my-a>{name}</my-a>', 1)?.props.children).toEqual({ value: '{name}' });
  });

  it('is all of the text between two tags that has a block of its language', async () => {
    const blocks = { grammar: 'html', blocks: /[@{}]/, attribute, ...printers } as const;
    const { elementAt } = await codeLanguage(blocks);
    expect(elementAt('<a>@if (on) { On }</a>', 1)?.props.children).toEqual({
      code: '@if (on) { On }',
    });
    expect(elementAt('<a>On</a>', 1)?.props.children).toEqual({ value: 'On' });
  });

  it('ends at the braces its language closes it with', () => {
    const vue = { grammar: 'html', code: ['{{', '}}'], attribute, ...printers } as const;
    return expect(
      codeLanguage(vue).then((language) => language.elementAt('<A>{{ a < b }}</A>', 1)?.props)
    ).resolves.toEqual({ children: { code: 'a < b' } });
  });
});

describe('the dialect of a renderer', () => {
  it('is the one it registered', () => {
    const dialect: CodeDialect = { grammar: 'jsx', attribute, ...printers };
    registerCodeDialect(dialect);
    expect(getCodeDialect()).toBe(dialect);
  });
});
