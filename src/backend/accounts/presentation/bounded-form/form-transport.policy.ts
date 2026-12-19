type TransportRejection = "unsupported-media-type" | "malformed" | "too-large";

const maximumFormBytes = 8192;

const rejectFormTransport = (headers: Headers): TransportRejection | undefined => {
  const coding = headers.get("content-encoding");
  if (coding !== null && coding.trim().toLowerCase() !== "identity") {
    return "unsupported-media-type";
  }
  if (!contentTypeAccepted(headers.get("content-type"))) {
    return "unsupported-media-type";
  }
  const value = headers.get("content-length");
  if (value === null) {
    return undefined;
  }
  const length = Number(value);
  if (!isDecimal(value) || !Number.isSafeInteger(length)) {
    return "malformed";
  }
  return length > maximumFormBytes ? "too-large" : undefined;
};

const isDecimal = (value: string): boolean =>
  value.length > 0 && value.split("").every((character) => character >= "0" && character <= "9");

const contentTypeAccepted = (value: string | null): boolean => {
  if (!value) {
    return false;
  }

  const parts = value.split(";").map((part) => part.trim().toLowerCase());
  if (parts[0] !== "application/x-www-form-urlencoded") {
    return false;
  }
  if (parts.length === 1) {
    return true;
  }
  return parts.length === 2 && parts[1] === "charset=utf-8";
};

export const formTransport = { maximumFormBytes, rejection: rejectFormTransport } as const;
