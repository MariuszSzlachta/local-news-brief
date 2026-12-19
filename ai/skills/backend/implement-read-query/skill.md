---
name: implement-read-query
description: Load this skill when implementing or reviewing a backend operation that reads a typed list through one persistence port.
---

# Backend Read Query

## Hard Rules

- Do not declare the read use case with the `function` keyword. Export it as a `const` arrow function.
- Do not parse or validate raw input in the use case. Keep transport fields and HTTP responses at the boundary. If the boundary parser uses a regular expression, give the pattern a name outside the parser. Pass a validated domain value into the query.
- Do not derive business filters inside the use case. The domain owns the date field, the time zone, and any inclusive or exclusive bounds. Do not substitute `createdAt` for the domain's edition date or compute a day with a hard-coded millisecond duration.
- Do not use a mutable `Date` as the query contract for a calendar date. Do not mutate query input or the returned list.
- Do not import Next.js, a database driver, a concrete adapter, or a global query bus from the use case. Inject the application-owned read port and perform the data access in its infrastructure implementation.
- Do not add branches, loops, sorting, or result transformations to a direct read use case. Its body returns the single read-port call.
- Do not return an unspecified entity shape, a persistence row, or a view model from a list read. Declare the named list-item DTO and an explicit `Promise<readonly ItemDto[]>` return type. Preserve the empty list or the read failure returned by the port.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Read input | `*.query.ts` | `list-briefs-by-day.query.ts` exports `ListBriefsByDayQuery`. |
| Read operation | `*.use-case.ts` | `list-briefs-by-day.use-case.ts` exports `listBriefsByDay`. |
| Persistence port | `*.port.ts` | `briefs-by-edition-date.port.ts` exports `BriefsByEditionDatePort`. |
| List item | `*.dto.ts` | `brief-list-item.dto.ts` exports `BriefListItemDto`. |
| Persistence adapter | `*.adapter.ts` | Name the infrastructure implementation for its read and storage technology. |

## Canonical Pattern

### 1. List brief summaries by edition date

```typescript
// ❌ ANTI-PATTERN — the route parses input, chooses a UTC creation-time
// filter, computes bounds with literals, and declares an ad hoc result.
// [Dependency] A global bus hides the read operation's persistence contract.
import { queryBus } from "@/server/cqrs/query-bus";

// [Result contract] The generic name leaves the caller guessing whether this is
// an entity, DTO, or view model.
type Brief = {
  // [Result contract] The ID sits in a route-local type instead of the named
  // list-item DTO shared with callers.
  id: string;
  // [Result contract] The title projection lives in the route, where callers and
  // the persistence adapter cannot share its contract.
  title: string;
  // [Result contract] This exposes a creation timestamp the edition list does not
  // require and leaves its format unspecified.
  createdAt: string;
};

// [Query input] This class models a timestamp range where the operation expects
// an edition date.
class ListBriefsByDayQuery {
  // [Query input] The caller must compute both bounds before creating the query,
  // so the caller ends up deciding domain policy.
  constructor(
    // [Domain policy] The inclusive start is arbitrary, and readonly protects the
    // reference while the Date remains mutable.
    readonly fromInclusive: Date,
    // [Domain policy] The caller supplies the exclusive end as another mutable
    // Date with no domain guarantee about the interval.
    readonly toExclusive: Date,
  // [Query input] The empty body accepts the endpoints as supplied, including
  // reversed or invalid dates.
  ) {}
}

// [Responsibility] The example uses a function declaration in place of a const
// read use case and puts the operation inside an HTTP handler.
export async function GET(request: Request) {
  // [Validation] A raw, nullable HTTP string enters the same body that dispatches
  // the read.
  const day = new URL(request.url).searchParams.get("day");

  // [Validation] The inline regex and missing-value check add a branch to the
  // read path. The pattern checks shape alone.
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    // [Transport] An HTTP error becomes an exit path of the function presented as
    // the query.
    return Response.json({ error: "Use YYYY-MM-DD." }, { status: 400 });
  }

  // [Domain policy] The Z suffix hard-codes UTC and turns a calendar date into an
  // instant before applying the edition rule.
  const fromInclusive = new Date(`${day}T00:00:00.000Z`);
  // [Complexity] A second branch combines Date validity with a separate string
  // comparison inside the read path.
  if (
    // [Validation] Invalid-date detection belongs in the boundary parser that
    // creates the validated input.
    Number.isNaN(fromInclusive.getTime()) ||
    // [Validation] A serialization round trip and a hard-coded slice length
    // detect date normalization inside the read.
    fromInclusive.toISOString().slice(0, 10) !== day
  // [Complexity] Opens another error path in the function that also dispatches
  // the query.
  ) {
    // [Transport] This second HTTP response adds another exit to the read path.
    return Response.json({ error: "Invalid day." }, { status: 400 });
  }

  // [Magic numbers] The literals encode a fixed 24-hour duration and hard-wire
  // the exclusive bound in the handler.
  const toExclusive = new Date(fromInclusive.getTime() + 24 * 60 * 60 * 1000);

  // [Persistence] Dispatch hides the read implementation, and the caller supplies
  // the mutable result type that the port should declare.
  const briefs = await queryBus.execute<Brief[]>(
    // [Domain policy] The call forwards handler-derived instants where the
    // persistence port should receive the validated edition date.
    new ListBriefsByDayQuery(fromInclusive, toExclusive),
  );

  // [Transport] The operation returns an HTTP response containing the ad hoc
  // shape in place of the typed list.
  return Response.json({ briefs });
}
```

```typescript
// ✅ CANONICAL — one typed read through the injected persistence port.

// list-briefs-by-day.query.ts
import type { EditionDate } from "@/backend/briefs/domain/edition-date.vo";

export type ListBriefsByDayQuery = Readonly<{
  editionDate: EditionDate;
}>;

// brief-list-item.dto.ts
export type BriefListItemDto = Readonly<{
  id: string;
  title: string;
}>;

// briefs-by-edition-date.port.ts
import type { BriefListItemDto } from "@/backend/briefs/application/brief-list-item.dto";
import type { EditionDate } from "@/backend/briefs/domain/edition-date.vo";

export type BriefsByEditionDatePort = Readonly<{
  listByEditionDate: (
    editionDate: EditionDate,
  ) => Promise<readonly BriefListItemDto[]>;
}>;

// list-briefs-by-day.use-case.ts
import type { BriefListItemDto } from "@/backend/briefs/application/brief-list-item.dto";
import type { BriefsByEditionDatePort } from "@/backend/briefs/application/briefs-by-edition-date.port";
import type { ListBriefsByDayQuery } from "@/backend/briefs/application/list-briefs-by-day.query";

export const listBriefsByDay = (
  { editionDate }: ListBriefsByDayQuery,
  briefs: BriefsByEditionDatePort,
): Promise<readonly BriefListItemDto[]> =>
  briefs.listByEditionDate(editionDate);
```

In this example, the boundary constructs the validated `EditionDate`. The adapter matches the stored edition date and projects `id` and `title`. A brief created on the previous day belongs to the result when its edition date matches the query.
