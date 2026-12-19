# Work under contention

Follow [contract ownership](contract-ownership.md) for all callers including scheduled work and maintenance.

## Bound before allocation

- Specify workload mix, peak arrival rate, concurrency, data cardinality, hot-key skew, replica count and an agreed latency and error budget. Derive total connection demand across workers and replicas, including maintenance and rollout overlap. Reserve capacity for health and recovery. Account for requests waiting for connections and time spent holding them.
- Budget bytes while reading, result and batch sizes, queries per request, maximum fan-out, queue depth, deadlines, cancellation and retry attempts. Reject or shed excess work predictably before expensive dependencies. Share in-flight work by stable identity when permitted. Bound cache size and staleness and isolate owners. Keep personalized reads separate from fetching, generation and refresh.
- Publish a completely initialized runtime. Share one pool per role and lifecycle, release partial allocations on any failure, evict failed initialization and close exactly once even before first query. Name timeout units. Avoid per-request pool creation and unbounded parallelism.

## Serialize the invariant

- Give retries the same operation identity. Use a database constraint or conditional mutation for every contested invariant. Establish canonical keys and deterministic lock order. Check zero rows. Keep remote calls outside open write transactions. Commit ownership first, run work once, then release only by matching owner and proven disposition. Keep uncertain markers for reconciliation with bounded attempts, age monitoring and an explicit recovery owner.
- Keep typed storage expressions, result codecs and schema details in infrastructure. Check migration compatibility including generated fields, nullability, bigint, date and time zone semantics. Index the actual predicate and ordering. Inspect query plans with realistic cardinality. Use stable pagination and deterministic ties. Recheck eligibility inside conditional writes after selection.
- Prove concurrent behavior through independent connections, controlled interleavings, actual commit followed by lost acknowledgement, confirmed rollback, partial work and safe repeat. Read back counters, ownership and affected records through an independent observer. Never infer persistence solely from an HTTP status or mock.
- Before a capacity claim, record revision, environment, seed size, mix, duration, throughput, p95/p99, error and saturation rates, pool wait, lock time, query count, backlog and recovery after overload. Include slow dependency, hot partition, cold start and retry burst. Compare against agreed limits. Missing target or measurements leaves capacity unverified. Keep labels bounded and remove payloads and identifiers from diagnostics.
