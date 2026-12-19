declare const readerId: unique symbol;

export type ReaderId = string & { readonly [readerId]: true };
