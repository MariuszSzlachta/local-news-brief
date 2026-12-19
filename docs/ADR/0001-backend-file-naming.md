---
status: in-force
date: 2026-12-10
---

# 0001. Name backend files by role

## Context

A backend filename should identify both the subject of the file and its responsibility. A fixed role vocabulary gives developers and scaffolding tools the same convention to follow and gives a verifier a finite set of suffixes to check.

## Decision

Name backend TypeScript source files `<name>.<role>.ts`. The subject name matches `[a-z0-9]+(?:-[a-z0-9]+)*`, and the role comes from the catalog below. For example, `brief-draft.entity.ts` identifies the draft as a domain entity and `edition-key.vo.ts` identifies the edition key as a value object.

Use the most specific role in the catalog. For example, `briefs-postgres.repository.ts` implements a persistence port, so it uses `.repository.ts`. `rss-item.parser.ts` reads the wire format, and `source-item.mapper.ts` transforms the parsed data into the application representation.

A read model shapes data for a particular query. A DTO defines the data transferred across a boundary. For example, `edition-list.read-model.ts` can define the projection used by the archive query, and `edition-list-item.dto.ts` can define the fields returned to the caller. A direct read can return a DTO when it uses one representation.

For a colocated test of a source file, append `.test` before `.ts`, as in `edition-key.vo.test.ts`. Keep filenames reserved by Next.js in their framework-defined locations, as with `src/app/api/briefs/route.ts`.

### Domain

| Suffix | Responsibility |
| --- | --- |
| `.entity.ts` | A domain entity with identity that controls its own state transitions. |
| `.vo.ts` | An immutable value object that validates its value at creation and compares by value. |
| `.aggregate.ts` | An aggregate root that enforces invariants across its group of domain objects. |
| `.event.ts` | A domain event that describes a fact that has already occurred. |
| `.rule.ts` | One domain rule that determines whether a state or operation is allowed. |
| `.policy.ts` | A named business decision based on the situation and applicable rules. |
| `.specification.ts` | A matching criterion that can be composed with other criteria. |
| `.factory.ts` | Construction of a valid domain object when creation requires multiple steps. |
| `.error.ts` | A named domain error with a code and the data required to handle it. |

### Application

| Suffix | Responsibility |
| --- | --- |
| `.use-case.ts` | The implementation of one application operation. |
| `.command.ts` | Input to an operation that can change state. |
| `.query.ts` | Input to a read operation. |
| `.result.ts` | The explicit set of outcomes an operation can return. |
| `.port.ts` | The contract of a dependency required by the application layer. |
| `.contract.ts` | The operation signature exposed to a caller, including input and result types. |
| `.dto.ts` | A data structure transferred across a module or process boundary. |
| `.mapper.ts` | A transformation between two typed representations of the same data. |
| `.workflow.ts` | Coordination of a multi-step process that can resume from recorded progress. |

### Entry points and data formats

| Suffix | Responsibility |
| --- | --- |
| `.controller.ts` | Translation of an HTTP request into a use-case invocation. |
| `.middleware.ts` | A shared step in the request pipeline, such as assigning a request ID. |
| `.guard.ts` | A check that a caller can access an operation or resource. |
| `.consumer.ts` | Receipt of a queued message and dispatch to the appropriate use case. |
| `.job.ts` | The execution entry point for one background task. |
| `.schedule.ts` | The definition of when a job runs, including its time zone when relevant. |
| `.parser.ts` | Reading data from an input format, such as an RSS XML document. |
| `.schema.ts` | A runtime-checkable definition of a data structure and its field types. |
| `.validator.ts` | Validation of relationships between fields or conditions that depend on the input context. |
| `.pattern.ts` | Named regular expression patterns. |
| `.serializer.ts` | Encoding typed data for storage or transport. |
| `.presenter.ts` | Mapping an operation result to the format expected by a caller, such as an HTTP status and body. |

### Integrations and runtime

| Suffix | Responsibility |
| --- | --- |
| `.adapter.ts` | Implementation of an application port for a specific technology. |
| `.client.ts` | Connection to an external system or handling of its protocol. |
| `.repository.ts` | Loading and saving domain objects in durable storage. |
| `.read-model.ts` | A data projection shaped for a specific read operation. |
| `.migration.ts` | One versioned storage schema or data change implemented in TypeScript. |
| `.publisher.ts` | Delivery of messages to a queue or event broker. |
| `.config.ts` | Reading and validating runtime settings for a module. |
| `.composition.ts` | Wiring use cases to implementations of their ports. |
| `.cache.ts` | Cache access, key selection, and invalidation for named data. |
| `.prompt.ts` | Instructions for an AI model and the definition of how input data is inserted. |

## Consequences

Code generators use the same filename grammar and role catalog as handwritten backend code. Any skill that generates backend files must include a deterministic Node.js verifier written in TypeScript. Its naming checks cover the subject name, the allowed suffixes, the test naming rule, and applicable framework-reserved filenames. Role-specific behavior is checked against the contract of the skill that generates it.

Adding a suffix or changing its meaning requires a new ADR that supersedes this one.
