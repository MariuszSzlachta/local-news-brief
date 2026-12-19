const routingTables = `
  CREATE TABLE routing_run (
    schema_version INTEGER NOT NULL PRIMARY KEY CHECK (schema_version = 1),
    map_digest TEXT NOT NULL
  ) STRICT;

  CREATE TABLE routing_operation (id TEXT NOT NULL PRIMARY KEY) STRICT;

  CREATE TABLE routing_requirement (
    role TEXT NOT NULL CHECK (role IN ('implementer','reviewer','support')),
    skill TEXT NOT NULL,
    skill_file TEXT NOT NULL,
    verifier TEXT NOT NULL,
    input TEXT NOT NULL,
    input_position INTEGER NOT NULL CHECK (input_position IN (-1, 0)),
    PRIMARY KEY (role,skill,input)
  ) STRICT;

  PRAGMA user_version = 3;
`;

const routingExecutionTables = `
  CREATE TABLE routing_command (
    skill TEXT NOT NULL PRIMARY KEY,
    script TEXT NOT NULL,
    fixed_arguments TEXT NOT NULL CHECK (json_valid(fixed_arguments) AND json_type(fixed_arguments) = 'array')
  ) STRICT;

  CREATE TABLE skill_invocation (
    sequence INTEGER PRIMARY KEY,
    agent TEXT NOT NULL,
    skill TEXT NOT NULL,
    arguments TEXT NOT NULL CHECK (json_valid(arguments) AND json_type(arguments) = 'array'),
    UNIQUE (agent,skill,arguments),
    FOREIGN KEY (agent,skill) REFERENCES skill(agent,name)
  ) STRICT;

  CREATE TABLE routing_removal (path TEXT NOT NULL PRIMARY KEY REFERENCES scope(path)) STRICT;

  PRAGMA user_version = 4;
`;

const revisionBoundDecisions = `
  ALTER TABLE note ADD COLUMN revision TEXT;

  PRAGMA user_version = 5;
`;

export const sessionSchema = {
  initial: `
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE session (
    id TEXT NOT NULL PRIMARY KEY,
    task TEXT NOT NULL,
    started TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;

  CREATE TABLE scope (path TEXT NOT NULL PRIMARY KEY) STRICT;

  CREATE TABLE agent (
    id TEXT NOT NULL PRIMARY KEY,
    parent TEXT REFERENCES agent(id),
    role TEXT NOT NULL CHECK (role IN ('implementer','reviewer','support')),
    assignment TEXT NOT NULL,
    round INTEGER UNIQUE CHECK (round BETWEEN 1 AND 4),
    revision TEXT,
    started TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK ((parent IS NULL) = (role = 'implementer')),
    CHECK ((role = 'reviewer') = (round IS NOT NULL AND revision IS NOT NULL))
  ) STRICT;

  CREATE UNIQUE INDEX one_implementer ON agent(role) WHERE role = 'implementer';

  CREATE TABLE runtime_binding (
    agent TEXT NOT NULL PRIMARY KEY REFERENCES agent(id),
    platform TEXT NOT NULL,
    platform_session_id TEXT NOT NULL,
    bound TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;

  CREATE TABLE skill (
    agent TEXT NOT NULL REFERENCES agent(id),
    name TEXT NOT NULL,
    verifier TEXT NOT NULL,
    PRIMARY KEY (agent,name)
  ) STRICT;

  CREATE TABLE skill_argument (
    agent TEXT NOT NULL,
    skill TEXT NOT NULL,
    position INTEGER NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (agent,skill,position),
    FOREIGN KEY (agent,skill) REFERENCES skill(agent,name)
  ) STRICT;

  CREATE TABLE note (
    sequence INTEGER PRIMARY KEY,
    agent TEXT NOT NULL REFERENCES agent(id),
    kind TEXT NOT NULL CHECK (kind IN ('used','skipped','decision','violation','recovered','no-decisions')),
    subject TEXT NOT NULL,
    detail TEXT NOT NULL,
    alternative TEXT,
    reason TEXT,
    recorded TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    revision TEXT
  ) STRICT;

  CREATE UNIQUE INDEX one_skill_disposition ON note(agent, subject, kind) WHERE kind IN ('used','skipped');
  CREATE UNIQUE INDEX one_violation ON note(agent, subject) WHERE kind = 'violation';
  CREATE UNIQUE INDEX one_recovery ON note(agent, subject) WHERE kind = 'recovered';

  CREATE TABLE gate (
    sequence INTEGER PRIMARY KEY,
    agent TEXT NOT NULL REFERENCES agent(id),
    name TEXT NOT NULL,
    skill TEXT,
    revision TEXT NOT NULL,
    status INTEGER NOT NULL,
    evidence TEXT NOT NULL,
    recorded TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    FOREIGN KEY (agent,skill) REFERENCES skill(agent,name)
  ) STRICT;

  CREATE TABLE finding (
    id TEXT NOT NULL PRIMARY KEY,
    reviewer TEXT NOT NULL REFERENCES agent(id),
    severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low')),
    location TEXT NOT NULL,
    mistake TEXT NOT NULL,
    effect TEXT NOT NULL
  ) STRICT;

  CREATE TABLE response (
    finding TEXT NOT NULL PRIMARY KEY REFERENCES finding(id),
    agent TEXT NOT NULL REFERENCES agent(id),
    cause TEXT NOT NULL,
    change TEXT NOT NULL,
    prevention TEXT NOT NULL
  ) STRICT;

  CREATE TABLE confirmation (
    finding TEXT NOT NULL REFERENCES finding(id),
    reviewer TEXT NOT NULL REFERENCES agent(id),
    evidence TEXT NOT NULL,
    PRIMARY KEY (finding,reviewer)
  ) STRICT;

  CREATE TABLE verdict (
    reviewer TEXT NOT NULL PRIMARY KEY REFERENCES agent(id),
    result TEXT NOT NULL CHECK (result IN ('APPROVED','NEEDS_CHANGES','ABORTED')),
    evidence TEXT NOT NULL
  ) STRICT;

  CREATE TABLE retrospective (
    sequence INTEGER PRIMARY KEY,
    agent TEXT NOT NULL REFERENCES agent(id),
    worked TEXT NOT NULL,
    problems TEXT NOT NULL,
    improvement TEXT NOT NULL,
    ended TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;

  CREATE TABLE resumption (
    retrospective INTEGER PRIMARY KEY REFERENCES retrospective(sequence),
    reason TEXT NOT NULL,
    resumed TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;

  ${routingTables}
  ${routingExecutionTables}
  PRAGMA user_version = 5;
`,
  upgrade: `
  ALTER TABLE confirmation RENAME TO previous_confirmation;
  CREATE TABLE confirmation (
    finding TEXT NOT NULL REFERENCES finding(id),
    reviewer TEXT NOT NULL REFERENCES agent(id),
    evidence TEXT NOT NULL,
    PRIMARY KEY (finding,reviewer)
  ) STRICT;
  INSERT INTO confirmation(finding,reviewer,evidence) SELECT finding,reviewer,evidence FROM previous_confirmation;
  DROP TABLE previous_confirmation;

  ALTER TABLE retrospective RENAME TO previous_retrospective;
  CREATE TABLE retrospective (
    sequence INTEGER PRIMARY KEY,
    agent TEXT NOT NULL REFERENCES agent(id),
    worked TEXT NOT NULL,
    problems TEXT NOT NULL,
    improvement TEXT NOT NULL,
    ended TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;
  INSERT INTO retrospective(agent,worked,problems,improvement,ended)
    SELECT agent,worked,problems,improvement,ended FROM previous_retrospective;
  DROP TABLE previous_retrospective;

  CREATE TABLE resumption (
    retrospective INTEGER PRIMARY KEY REFERENCES retrospective(sequence),
    reason TEXT NOT NULL,
    resumed TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;

  PRAGMA user_version = 1;
`,
  addRuntimeBinding: `
  CREATE TABLE runtime_binding (
    agent TEXT NOT NULL PRIMARY KEY REFERENCES agent(id),
    platform TEXT NOT NULL,
    platform_session_id TEXT NOT NULL,
    bound TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ) STRICT;

  PRAGMA user_version = 2;
`,
  addRouting: routingTables,
  addRoutingExecution: routingExecutionTables,
  revisionBoundDecisions,
};
