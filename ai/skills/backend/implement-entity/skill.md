---
name: implement-entity
description: Load this skill when implementing or reviewing a domain entity with stable identity, typed state, and controlled state transitions.
---

# Domain Entity

## Hard Rules

- Do not derive identity from mutable attributes. Keep the same typed identity when replacing the state of an existing entity.
- Do not expose a public constructor. Use a static `create` factory. Delegate entity-level invariant checks to private methods and report violations with a stable `DomainInvariantError` code.
- Do not represent a known domain concept with an ambiguous primitive or repeat a value object's invariant in the entity. Compose validated value objects and keep rules about their combination in the entity.
- Do not expose setters or generic `Partial<State>` updates. Use complete replacement for operations that submit complete state. Add a named domain transition when the change depends on existing state or represents distinct domain behavior.
- Do not expose mutable references. Return the existing state reference when both its container and nested values are immutable. If the caller supplies a mutable container, snapshot it once at construction.
- Do not import transport, UI, persistence, or framework dependencies into the entity. Keep version checks and storage mappings in the persistence boundary.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Domain entity | `*.entity.ts` | `reading-preferences.entity.ts` exports `ReadingPreferencesEntity`. The class name ends in `Entity`. |
| Entity identity | `*.vo.ts` | `owner-id.vo.ts` defines `OwnerId`. |
| Component value | `*.vo.ts` | Name the value for its meaning, such as `FontSize`, `FontFamily`, or `LineHeightRatio`. |

## Canonical Pattern

### 1. Replace reading preferences while preserving entity identity

```typescript
// ❌ ANTI-PATTERN — raw primitives and generic patches drive entity state.

// [Identity] An alias for string cannot distinguish owner IDs from other text.
type OwnerId = string;

// [State] The bundle combines four raw fields under a broad type name.
type TypographySettings = Readonly<{
  // [Domain value] Any string is accepted as a font family.
  fontFamily: string;
  // [Units] The number carries no font-size unit.
  fontSize: number;
  // [Units] The number cannot distinguish a multiplier from a length.
  lineHeight: number;
  // [Scope] Letter spacing is added without a requirement for it.
  letterSpacing: number;
}>;

// [Transition] A generic patch accepts any subset, including an empty edit.
type TypographyChanges = Partial<TypographySettings>;

// [Naming] The exported class name omits its Entity role.
export class ReadingPreferences {
  // [State] The field will be reassigned to support arbitrary patches.
  private typography: TypographySettings;

  // [Construction] A public constructor combines validation and construction.
  constructor(
    // [Identity] The entity receives an unchecked primitive as its identity.
    public readonly ownerId: OwnerId,
    // [State] The entity takes raw settings in place of validated values.
    settings: TypographySettings,
  ) {
    // [Error contract] Identity validation throws an untyped Error.
    if (!ownerId.trim()) throw new Error("ownerId cannot be empty");
    // [Ownership] The entity validates every individual typography field.
    this.typography = ReadingPreferences.validate(settings);
  }

  // [Read contract] The accessor exposes the raw settings shape.
  getTypography(): TypographySettings {
    // [Copying] It allocates a new object for every read of a frozen state.
    return { ...this.typography };
  }

  // [Transition] The operation accepts partial edits for a complete form.
  changeTypography(changes: TypographyChanges): void {
    // [Mutation] The entity rewrites itself through a generic merge.
    this.typography = ReadingPreferences.validate({
      // [Merge] Old fields survive even when the caller intends replacement.
      ...this.typography,
      // [Merge] Any supplied field wins without a named domain transition.
      ...changes,
    });
  }

  // [Ownership] One validator takes over invariants of independent values.
  private static validate(settings: TypographySettings): TypographySettings {
    // [Domain value] A nonempty string is treated as an allowed font family.
    if (!settings.fontFamily.trim()) {
      // [Error contract] A plain message replaces a typed invariant code.
      throw new Error("fontFamily cannot be empty");
    }
    // [Domain value] Font size is checked as a raw number without a unit.
    if (!Number.isFinite(settings.fontSize) || settings.fontSize <= 0) {
      // [Error contract] The caller cannot identify this invariant by type.
      throw new Error("fontSize must be a positive number");
    }
    // [Domain value] A numeric range check leaves line-height meaning implicit.
    if (!Number.isFinite(settings.lineHeight) || settings.lineHeight <= 0) {
      // [Error contract] The rule is carried only in exception text.
      throw new Error("lineHeight must be a positive number");
    }
    // [Scope] The validator checks an extra field outside this operation.
    if (!Number.isFinite(settings.letterSpacing)) {
      // [Error contract] The extra failure also lacks a stable code.
      throw new Error("letterSpacing must be a finite number");
    }

    // [State] Freezing protects these scalars but leaves them raw primitives.
    return Object.freeze({ ...settings });
  }
}
```

```typescript
// ✅ CANONICAL — stable identity and validated, immutable components.
// reading-preferences.entity.ts
import type { OwnerId } from "@/shared/core/identity/owner-id.vo";
import type { FontFamily } from "@/shared/core/reading/font-family.vo";
import type { FontSize } from "@/shared/core/reading/font-size.vo";
import type { LineHeightRatio } from "@/shared/core/reading/line-height-ratio.vo";

type ReadingTypography = Readonly<{
  fontFamily: FontFamily;
  fontSize: FontSize;
  lineHeight: LineHeightRatio;
}>;

export class ReadingPreferencesEntity {
  // Freeze the entity so its identity and state reference stay stable.
  private constructor(
    public readonly ownerId: OwnerId,
    public readonly typography: ReadingTypography,
  ) {
    Object.freeze(this);
  }

  static create(
    ownerId: OwnerId,
    typography: ReadingTypography,
  ): ReadingPreferencesEntity {
    // Snapshot the incoming container once. Its components are immutable VOs.
    return new ReadingPreferencesEntity(
      ownerId,
      Object.freeze({ ...typography }),
    );
  }
}
```

The use case constructs the new state with the same `ownerId`, then saves
the replacement with the expected version. The entity can return the same
typography reference safely because the container and its values are
immutable. This operation replaces the entire state. If a business rule
later depends on the previous state, express it as a named domain transition.
