declare const readerPassword: unique symbol;

/** Original credential after Accounts checks its UTF-16 length and control characters. */
export type ReaderPassword = string & { readonly [readerPassword]: true };
