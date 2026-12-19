declare const trustedSource: unique symbol;
declare const admissionBucketKey: unique symbol;

/** A source address that has passed the trusted ingress parser. */
export type TrustedAdmissionSource = string & { readonly [trustedSource]: true };

/** A PostgreSQL normalized prefix produced by readAdmissionContext. */
export type AdmissionBucketKey = string & { readonly [admissionBucketKey]: true };
