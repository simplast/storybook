import { createLanguage } from './reader.ts';
import type { CodeDialect, CodeLanguage } from './types.ts';
import { javascript } from './values.ts';

export const jsx = (dialect: CodeDialect): CodeLanguage =>
  createLanguage(
    {
      parse: (code) => javascript.parse(code),
      // A fragment is neither: it has no name, and a place in it is in the element around it.
      tags: ['JSXOpenTag', 'JSXSelfClosingTag'],
      names: ['JSXIdentifier', 'JSXBuiltin', 'JSXMemberExpression', 'JSXNamespacedName'],
      attribute: 'JSXAttribute',
      end: 'JSXEndTag',
      selfClosingEnd: 'JSXSelfCloseEndTag',
      closeTag: 'JSXCloseTag',
      codeIn: (content) =>
        content.every(({ name }) => name === 'JSXText' || name === 'JSXEscape')
          ? content.filter(({ name }) => name === 'JSXEscape')
          : undefined,
      brackets: ['{', '}'],
    },
    dialect
  );
