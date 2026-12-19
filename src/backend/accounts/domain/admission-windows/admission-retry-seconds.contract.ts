declare const admissionRetryDelay: unique symbol;

export type AdmissionRetrySeconds = number & { readonly [admissionRetryDelay]: true };
