import { z } from "zod";
import { cookieWirePatterns } from "@/shared/backend/http/accounts-session-cookie/cookie-wire.pattern";
import { accountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.profile";

type CookieAction = "issue" | "clear";
type CookiePair = Readonly<{ name: string; value: string }>;
type RawAttributes = ReadonlyMap<string, string | undefined>;
const profile = accountsSessionCookie;
const attributeNames = new Set(["path", "max-age", "httponly", "samesite", "secure", "expires"]);

const readPair = (pair: string): CookiePair | undefined => {
  const equals = pair.indexOf("=");
  if (equals <= 0) {
    return undefined;
  }
  const value = pair.slice(equals + 1);
  return cookieWirePatterns.outsideCookieOctets.test(value) ? undefined : { name: pair.slice(0, equals), value };
};

const readAttribute = (segment: string): readonly [string, string | undefined] => {
  const attribute = segment.trim();
  const equals = attribute.indexOf("=");
  const key = (equals < 0 ? attribute : attribute.slice(0, equals)).toLowerCase();
  return [key, equals < 0 ? undefined : attribute.slice(equals + 1)];
};

const readAttributes = (segments: readonly string[]): RawAttributes | undefined => {
  const pairs = segments.map(readAttribute);
  const attributes = new Map(pairs);
  if (attributes.size !== segments.length || pairs.some(([key]) => !attributeNames.has(key))) {
    return undefined;
  }
  return attributes;
};

const hasFlag = (attributes: RawAttributes, name: "httponly" | "secure"): boolean =>
  attributes.has(name) && attributes.get(name) === undefined;

const matchesExpiry = (attributes: RawAttributes): boolean => {
  if (!attributes.has("expires")) {
    return true;
  }
  const expiry = attributes.get("expires");
  return expiry !== undefined && cookieWirePatterns.httpDate.test(expiry) && Number.isFinite(Date.parse(expiry));
};

const matchesAttributes = (attributes: RawAttributes, action: CookieAction, secure: boolean): boolean =>
  attributes.get("path") === profile.path &&
  attributes.get("max-age") === String(action === "issue" ? profile.issueMaxAgeSeconds : profile.clearMaxAgeSeconds) &&
  attributes.get("samesite")?.toLowerCase() === profile.sameSite &&
  hasFlag(attributes, "httponly") === profile.httpOnly &&
  (secure ? hasFlag(attributes, "secure") : !attributes.has("secure")) &&
  matchesExpiry(attributes);

const isClearCompanion = (name: string, secure: boolean): boolean => {
  const prefix = secure ? "__Secure-" + profile.cookiePrefix : profile.cookiePrefix;
  const sessionData = prefix + ".session_data";
  if (name === sessionData || name === prefix + ".dont_remember") {
    return true;
  }
  if (!name.startsWith(sessionData + ".")) {
    return false;
  }
  // Existing signed-out browsers may still send numbered SDK session-data chunks.
  const suffix = name.slice(sessionData.length + 1);
  const index = Number(suffix);
  return Number.isSafeInteger(index) && index >= 0 && String(index) === suffix;
};

type ValidatedCookieLine = CookiePair & Readonly<{ line: string }>;

const readCookieLine = (line: string, action: CookieAction, secure: boolean): ValidatedCookieLine | undefined => {
  if (cookieWirePatterns.outsideVisibleAscii.test(line)) {
    return undefined;
  }
  const [pairSegment = "", ...attributeSegments] = line.split(";");
  const pair = readPair(pairSegment);
  const attributes = readAttributes(attributeSegments);
  if (pair === undefined || attributes === undefined || !matchesAttributes(attributes, action, secure)) {
    return undefined;
  }
  return { ...pair, line };
};

const canAccompanyClear = (cookie: ValidatedCookieLine, secure: boolean): boolean =>
  cookie.value === "" && isClearCompanion(cookie.name, secure);

const sameNamedCompanionsAgree = (companions: readonly ValidatedCookieLine[]): boolean =>
  new Set(companions.map(({ name }) => name)).size === new Set(companions.map(({ line }) => line)).size;

const matchesAction = (
  action: CookieAction,
  selected: ValidatedCookieLine,
  companions: readonly ValidatedCookieLine[],
  secure: boolean,
): boolean => action === "issue"
  ? selected.value !== "" && companions.length === 0
  : selected.value === "" && sameNamedCompanionsAgree(companions) &&
    companions.every((cookie) => canAccompanyClear(cookie, secure));

const validatedCookieWireLine = z.string().brand<"AccountsSessionCookieWireLine">();
export type AccountsSessionCookieArtifact<Action extends CookieAction> = Readonly<{
  action: Action;
  line: z.output<typeof validatedCookieWireLine>;
}>;

export const decodeAccountsSessionCookie = <Action extends CookieAction>(
  action: Action,
  secure: boolean,
  lines: readonly string[],
): AccountsSessionCookieArtifact<Action> | undefined => {
  const cookies = lines.map((line) => readCookieLine(line, action, secure))
    .filter((cookie) => cookie !== undefined);
  if (cookies.length !== lines.length) {
    return undefined;
  }
  const expectedName = secure ? profile.secureName : profile.localName;
  const sessionCookies = cookies.filter(({ name }) => name === expectedName);
  const [session] = sessionCookies;
  if (sessionCookies.length !== 1 || session === undefined) {
    return undefined;
  }
  const companions = cookies.filter(({ name }) => name !== expectedName);
  return matchesAction(action, session, companions, secure)
    ? { action, line: validatedCookieWireLine.parse(session.line) }
    : undefined;
};
