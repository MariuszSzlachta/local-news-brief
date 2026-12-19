---
name: implement-value-object
description: Load this skill when implementing or reviewing an immutable domain value defined by its invariants and equality.
---

# Domain Value Object

## Hard Rules

- Do not group fields into a value object solely because one use case accepts them together. Model independent concepts as separate values. Compose them into another value object only when the combination has domain meaning or an invariant of its own.
- Do not make a consumer depend on a composite type when it needs only one component. Give it the narrow value or behavior it uses.
- Do not expose public construction paths that bypass invariants. A public factory delegates checks to private methods and constructs the instance only after those checks pass. Keep transport parsing and form-specific restrictions outside the value object.
- Do not throw a generic `Error` for a broken invariant. Throw `DomainInvariantError` with a stable code. Translate user-correctable failures into operation results at the boundary that owns those outcomes.
- Do not expose setters, writable state, or mutable references. Guard runtime immutability. For composite values, contain immutable values or copy mutable inputs before retaining them.
- Do not define equality by object identity or external state. Include every component that changes the value's meaning, including its unit.
- Do not assume one unit for all inputs or convert relative units using implicit defaults. Declare the units supported by the product. Keep context-dependent conversion outside intrinsic equality and take its inputs explicitly.
- Do not introduce a class hierarchy solely for unit tags. Use a closed set when variants differ only in representation or conversion. Introduce a narrow polymorphic contract when variants actually require different behavior.
- Do not import HTTP, UI, storage adapters, or framework code into a domain value object.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Value object | `*.vo.ts` | `font-size.vo.ts` exports `FontSize`, and `line-height-ratio.vo.ts` exports `LineHeightRatio`. |
| Invariant failure | `*.error.ts` | `domain-invariant.error.ts` exports `DomainInvariantError`. Use stable codes named for the value and the violated rule. |
| Mutation input | `*.command.ts` | The application command names the operation and accepts the validated values it needs. |
| Rendering conversion | `*.mapper.ts` | `resolve-font-size-px.mapper.ts` exports `resolveFontSizePx` at the rendering boundary. |

## Canonical Pattern

### 1. Model reading preferences as independent values

```typescript
// ❌ ANTI-PATTERN — the class combines two independent preferences, assumes a
// single unit, and reports invariant failures through generic exceptions.

// [Scope] The broad name claims more domain meaning than these two fields.
export class ReadingTypography {
  // [Immutability] Private construction helps. Readonly here is compile-time.
  private constructor(
    // [Units] The field hard-wires pixels and cannot preserve relative units.
    public readonly fontSizePx: number,
    // [Meaning] The type cannot tell a ratio from a length.
    public readonly lineHeight: number,
  ) {}

  // [Composition] A caller must supply both values to construct either one.
  static create(fontSizePx: number, lineHeight: number): ReadingTypography {
    // [Factory] The public factory embeds the font-size invariant.
    if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) {
      // [Error contract] Generic Error erases the invariant and its code.
      throw new Error("Font size must be a positive finite number.");
    }

    // [Factory] The public factory also owns a separate line-height invariant.
    if (!Number.isFinite(lineHeight) || lineHeight <= 0) {
      // [Error contract] Consumers would have to inspect display text.
      throw new Error("Line height must be a positive finite number.");
    }

    // [Reuse] Construction returns a bundle even if a caller needs one value.
    return new ReadingTypography(fontSizePx, lineHeight);
  }

  // [Equality] Value comparison is appropriate, but forces both concerns in.
  equals(other: ReadingTypography): boolean {
    // [Equality] Equality is only available for the entire form-shaped bundle.
    return (
      // [Units] The assumption of pixels makes unit-aware equality impossible.
      this.fontSizePx === other.fontSizePx &&
      // [Meaning] The comparison has no declared line-height representation.
      this.lineHeight === other.lineHeight
    );
  }
}
```

```typescript
// ✅ CANONICAL — one exception contract with a machine-readable rule code.
// domain-invariant.error.ts
export class DomainInvariantError<Code extends string> extends Error {
  readonly code: Code;

  constructor(code: Code) {
    super(code);
    this.name = "DomainInvariantError";
    this.code = code;
  }
}
```

```typescript
// ✅ CANONICAL — FontSize owns its unit, amount, invariants, and equality.
// font-size.vo.ts
import { DomainInvariantError } from "@/shared/core/domain/domain-invariant.error";

// The product declares its supported units in one place.
const fontSizeUnits = ["px", "em", "rem"] as const;
type FontSizeUnit = (typeof fontSizeUnits)[number];

export class FontSize {
  readonly #amount: number;
  readonly #unit: FontSizeUnit;

  // Private scalar fields and a frozen instance protect the public surface.
  private constructor(amount: number, unit: FontSizeUnit) {
    this.#amount = amount;
    this.#unit = unit;
    Object.freeze(this);
  }

  // The factory coordinates validation and construction.
  static create(amount: number, unit: FontSizeUnit): FontSize {
    FontSize.assertValid(amount, unit);
    return new FontSize(amount, unit);
  }

  get amount(): number {
    return this.#amount;
  }

  get unit(): FontSizeUnit {
    return this.#unit;
  }

  // The unit is part of the stored preference and its intrinsic equality.
  equals(other: FontSize): boolean {
    return this.#amount === other.#amount && this.#unit === other.#unit;
  }

  private static assertValid(amount: number, unit: FontSizeUnit): void {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new DomainInvariantError("font-size.invalid-amount");
    }

    if (!fontSizeUnits.includes(unit)) {
      throw new DomainInvariantError("font-size.unsupported-unit");
    }
  }
}
```

```typescript
// ✅ CANONICAL — line height has its own meaning, invariant, and equality.
// line-height-ratio.vo.ts
import { DomainInvariantError } from "@/shared/core/domain/domain-invariant.error";

export class LineHeightRatio {
  readonly #value: number;

  private constructor(value: number) {
    this.#value = value;
    Object.freeze(this);
  }

  static create(value: number): LineHeightRatio {
    LineHeightRatio.assertValid(value);
    return new LineHeightRatio(value);
  }

  get value(): number {
    return this.#value;
  }

  equals(other: LineHeightRatio): boolean {
    return this.#value === other.#value;
  }

  private static assertValid(value: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new DomainInvariantError("line-height.invalid-ratio");
    }
  }
}
```

```typescript
// ✅ CANONICAL — the rendering boundary resolves a value in an explicit context.
// resolve-font-size-px.mapper.ts
import type { FontSize } from "@/shared/core/reading/font-size.vo";

type FontSizeContext = Readonly<{
  inheritedFontSizePx: number;
  rootFontSizePx: number;
}>;

export const resolveFontSizePx = (
  size: FontSize,
  context: FontSizeContext,
): number => {
  // Every supported unit must have an explicit resolution rule.
  const scale = {
    px: 1,
    em: context.inheritedFontSizePx,
    rem: context.rootFontSizePx,
  } satisfies Record<FontSize["unit"], number>;

  return size.amount * scale[size.unit];
};
```

- The application command accepts `FontSize` and `LineHeightRatio` as separate values. These invariants describe the example product's preferences: it accepts positive finite magnitudes and a unitless line-height multiplier.
- The rendering layer supplies validated computed sizes. With an inherited size of `20px` and a root size of `16px`, `1em` resolves to `20px` and `1rem` resolves to `16px`. The latter matches `16px` after resolution, while their intrinsic value equality stays false. [W3C Font-relative lengths](https://www.w3.org/TR/css-values-4/#font-relative-lengths)
