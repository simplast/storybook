import type { CodeDialect, CodeLanguage } from './types.ts';

export * from './dialect.ts';
export type * from './types.ts';

/**
 * Reads and writes the elements of code in the language of `dialect`: which element a place of the
 * code is in, what its tag gives it, and the code with one of its props written another way.
 *
 * The parser is the one CodeMirror colours that language with. It loads with the first call, so
 * nothing pays for it before an element is read.
 */
export async function codeLanguage(dialect: CodeDialect): Promise<CodeLanguage> {
  return dialect.grammar === 'jsx'
    ? (await import('./jsx.ts')).jsx(dialect)
    : (await import('./html.ts')).html(dialect);
}
