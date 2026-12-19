export const cookieWirePatterns = {
  outsideVisibleAscii: /[^ -~]/u,
  outsideCookieOctets: /[^\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]/u,
  httpDate: /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/u,
} as const;
