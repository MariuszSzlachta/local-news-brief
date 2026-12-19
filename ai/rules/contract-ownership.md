# Contract ownership across layers

## Project-wide conventions

- Apply [type clarity and file granularity](one-source-export.md) in every layer. Prefer existing precise names, document necessary type relationships with JSDoc, express readonly once at each level and group private parts by responsibility. Require a concrete benefit from each new abstraction, such as owning an invariant or isolating an effect.

- Read repositories from the public operation down. Give complex queries descriptive names and pass the existing transaction explicitly. Keep ordering, rollback and commit decisions at the operation boundary. Use generated Kysely types for persisted columns and narrow only additional domain facts in owned adapters.
- Follow [contract files](one-source-export.md) and [observable unit evidence](testing.md). A closed set of modes, outcomes or actions must fail compilation on an unhandled addition. Use exhaustive returns with an explicit result, a never check, or a complete mapping checked with satisfies Record. Treat unknown external input at the decoder separately.
- Share Zod schemas and limits for cross-platform form input. Use dependency-free constraints for HTML and messages, retain native submission and validate every request on the server. Keep UI frameworks and persistence packages outside shared input schemas.
- Keep interface text in feature-owned next-intl catalogs. Require matching keys, typed translation lookups, ICU plurals and locale-aware formatting of numbers and dates. Pass translations to pure view models. Persist stable operation names independently of translated labels.

Apply [architecture](../../docs/architecture.md) to data and effects as well as imports. Apply [narrow string types](narrow-string-types.md) and [refined primitives](refined-primitives.md) to every parameter, field, inferred return and collection element.

## Before assigning files

1. Trace one public action to its last observable effect. Name the context that owns each invariant, the raw source, first trusted value, consumers, first irreversible step and the final acknowledgement. Include unchanged readers, producers and alternate entry points. Write scope limits edits only.
2. Vary the provider while keeping the public transport. Then vary the transport while keeping the business intent. Neither change may alter the use case, domain, semantic port or their fixtures. Identify the adapter and composition edits each swap requires. Block acceptance if an unchanged dependency violates the invariant. Correct the approved scope before editing it.
3. Put decisions in the owning layer. Domain owns rules, application coordinates narrow capabilities, infrastructure interprets SDK and storage, presentation handles wire data, composition only wires already validated inputs. Shared core cannot hide a transport alias. Keep framework imports and package schemas out of pure layers.
4. Record the chosen contract, simplest viable alternative and a counterexample that distinguishes them. Include what would break if a new variant, second caller or late failure appeared. Preserve the difference between a verified fact, a proposed policy and a missing proof.

## At every boundary

- Decode once per trust transition. Separate bounded byte reading, lossless tokenization, structural errors, field semantics and cross-field policy only when the stages establish distinct facts. Preserve duplicate detection and error precedence. Reuse a native or installed parser when compatibility vectors agree. Isolate necessary protocol logic and put application expressions in named pattern files.
- Keep a single owner of finite values, units and defaults. Derive the discriminant, decoder output and exhaustive mapping from it. Couple required fields and results to the operation. Forbid permissive defaults, sentinel strings, casts, duplicate imports to expose a type, unrelated optional bags and re-widening through wrappers, aliases, arrays or return annotations. Prove an invalid substitution fails at the consumer. Document where each necessary open string stops.
- Keep real dynamic maps at ingress. Project the exact owned environment keys once. Distinguish missing, empty and invalid. Combine independent field errors by safe path and code. Check dependent policy only with valid premises. Preserve all independent diagnostics, never the secret or raw payload. Compose valid sub-results only.
- Distinguish no effect, confirmed effect and possible effect. For each operation map documented provider outcomes and exceptions to certainty, durable disposition, public result and retry. Status alone cannot prove absence of mutation. Await fallible work inside the boundary responsible for rejection. Treat lost acknowledgement separately from confirmed rollback. Verify a late emission failure against durable state.
- Give each function one reason to change and one level of detail. Prefer guard clauses and direct, named transformations. A class needs state, lifecycle or an invariant it enforces. Never use a static namespace, a forwarding wrapper or a second dispatch table to satisfy size, export or constant limits. Use a single exported function with local bindings or separate independently owned units. Keep dependencies minimal at each call.

## Acceptance

Inspect the complete flow for success, earliest rejection, ambiguous execution and recovery. Trace each fact to its authority and show where it stops. Challenge the smallest passing implementation with a change in transport, state or workload. One unproved transition blocks the affected outcome even if every edited file passes locally.
