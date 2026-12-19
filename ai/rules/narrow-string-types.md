# Narrow string types by default

Every proposed broad TypeScript `string` is a **HUGE WARNING**. Before introducing or widening a string contract, name the values the consumer actually accepts and choose the narrowest type that represents them.

- Use a string literal union or enum for a finite set such as a status, mode, action, or HTTP method. Derive the type from its authoritative registry or schema when one already owns the values.
- Use a template literal type for a constrained shape that TypeScript can express. Use a validated refined type or value object for identifiers and other values whose domain constraints require runtime checks.
- Decode raw input at its owning boundary. Pass the narrowed result to application and domain code so callers can use it without repeating validation or comparing free-form values to scattered literals.
- Require a concrete justification for plain `string`. Valid reasons include genuinely free-form text, opaque external data, or raw input at a decoder boundary. Explain which contract requires the full range of strings and where that unrestricted type stops.
