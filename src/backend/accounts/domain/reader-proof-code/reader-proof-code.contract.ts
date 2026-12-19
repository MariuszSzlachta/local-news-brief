declare const readerProofCode: unique symbol;

/** Validated ASCII decimal proof with leading zeroes preserved. */
export type ReaderProofCode = string & { readonly [readerProofCode]: true };
