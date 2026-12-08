/** What a tag gives a prop: the value the code writes out, or the code where it says it another way. */
export type CodeValue = { value: unknown } | { code: string };

/** An element of a story's code, as its tag is written. */
export interface CodeElement {
  /** The name its tag is opened with: `Button`, `Menu.Item`, `my-button`. */
  name: string;
  /** Where its tag starts in the code. Writing one of its props leaves that where it is. */
  at: number;
  /** What its tag gives, by prop. What stands between its tags is `children`. */
  props: Record<string, CodeValue>;
}

/** Reads and writes the elements of code in one language; see `codeLanguage`. */
export interface CodeLanguage {
  /** The innermost element the place `at` is in, or touches. */
  elementAt(code: string, at: number): CodeElement | undefined;
  /** The first element named `name`, and the first element of all when there is none. */
  firstElement(code: string, name?: string): CodeElement | undefined;
  /**
   * The code with `value` for `prop` of the element at `at`, or without the prop for `undefined`.
   * Nothing else of the code changes. `undefined` when there is nothing to change: no element at
   * `at`, a value the language has no code for, or children that are more than a value.
   */
  withProp(code: string, at: number, prop: string, value: unknown): string | undefined;
}

/**
 * What an attribute gives, and to which prop: a `value`, an `expression` that is read as the value
 * it writes out and is code otherwise, or `code` that is no value, such as an event listener.
 */
export type AttributeReading = { prop: string } & (
  | { value: unknown }
  | { expression: string }
  | { code: string }
);

/**
 * How a language writes its tags, for `codeLanguage`. A renderer owns the dialect of its language
 * and registers it with `registerCodeDialect`.
 *
 * Its tags are parsed as JSX or as HTML. In HTML, `selfClosing` says that `/>` closes any tag, and
 * `code` what opens and closes code in the markup, such as `['{', '}']` in Svelte: code runs to
 * the brace that matches its first one, and what it holds is never read as markup. `blocks`
 * matches what else makes the text between two tags code, such as `@if (on) {` in Angular.
 */
export type CodeDialect = (
  | { grammar: 'jsx' }
  | {
      grammar: 'html';
      selfClosing?: boolean;
      code?: readonly [open: string, close: string];
      blocks?: RegExp;
    }
) & {
  /**
   * Reads one attribute as written: its `name`, and what it holds. That is `undefined` for a name
   * alone, the string between its quotes when `quoted`, and its code otherwise, such as `{3}`.
   * `undefined` for what gives no prop, such as a spread.
   */
  attribute(name: string, value: string | undefined, quoted: boolean): AttributeReading | undefined;
  /**
   * The attribute that gives `value` to `prop`, or `''` where the language leaves it out for that
   * value.
   *
   * @throws {UnprintableArgError} For a value the language has no code for.
   */
  printAttribute(prop: string, value: unknown): string;
  /**
   * A value as it stands between an element's tags.
   *
   * @throws {UnprintableArgError} For a value the language has no code for.
   */
  printChildren(value: unknown): string;
};
