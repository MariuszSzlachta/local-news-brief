import { z } from "zod";

const readerHttpMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

type ReaderHttpMethod = z.output<typeof readerHttpMethodSchema>;
type ReaderHttpMethodRequest = Readonly<{ method: string | number | null }>;
type ReaderHttpMethodResult =
  | Readonly<{ status: "accepted"; method: ReaderHttpMethod }>
  | Readonly<{ status: "rejected" }>;

export const readerHttpMethods = {
  post: readerHttpMethodSchema.enum.POST,
  parse: (request: ReaderHttpMethodRequest): ReaderHttpMethodResult => {
    const method = readerHttpMethodSchema.safeParse(request.method);
    return method.success
      ? { status: "accepted", method: method.data }
      : { status: "rejected" };
  },
};
