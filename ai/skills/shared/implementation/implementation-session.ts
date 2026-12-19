import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { TextDecoder } from "node:util";
import { openSessionJournal } from "#implementation-journal";
import { captureSessionOutput } from "#implementation-output";
import { readRetrospective } from "#implementation-retrospective";
import { resolveSkillRouting } from "#skill-routing";

const run = (): number => {
  const [action, sessionId, ...args] = process.argv.slice(2);
  const identifier = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  if (!action || !sessionId || !identifier.test(sessionId)) {
    throw new Error("Usage: session:log -- <action> <session-id> <arguments>. Use a kebab-case session ID.");
  }

  const root = realpathSync(process.cwd());
  const opening = action === "open" || action === "open-notes";
  const base = join(root, "sessions");
  const currentDirectory = join(base, sessionId);
  const legacyDirectory = join(root, "ai", "session-logs", sessionId);
  const hasCurrentSession = lstatSync(currentDirectory, { throwIfNoEntry: false }) !== undefined;
  const hasLegacySession = lstatSync(legacyDirectory, { throwIfNoEntry: false }) !== undefined;
  if (hasCurrentSession && hasLegacySession) {
    throw new Error(`Session ${sessionId} exists in both the current and legacy session directories.`);
  }

  const directory = hasLegacySession ? legacyDirectory : currentDirectory;
  const path = join(directory, "journal.sqlite");
  const routing = action === "open" ? resolveSkillRouting(root, args.slice(2)) : undefined;
  const text = (value: string | undefined, label: string, preserveWhitespace = false): string => {
    if (!value?.trim() || value.length > 8000 || value.includes("\0")) {
      throw new Error(`Pass nonempty ${label} (at most 8000 characters).`);
    }

    return preserveWhitespace ? value : value.trim();
  };

  const id = (value: string | undefined, label: string): string => {
    const parsed = text(value, label);
    if (!identifier.test(parsed)) {
      throw new Error(`Use kebab-case for ${label}.`);
    }

    return parsed;
  };

  const exact = (expected: number): void => {
    if (args.length !== expected) {
      throw new Error(`${action} expects ${expected} argument(s) after the session ID.`);
    }
  };

  if (opening) {
    id(args[0], "implementer ID");
    text(args[1], "task description");
    if (action === "open-notes") {
      exact(2);
    } else if (routing?.paths.length === 0) {
      throw new Error("Record at least one source path in the slice scope.");
    }
    if (routing?.requirements.some((entry) => entry.skillId === "trace-contract-flow" && entry.input) &&
      !routing.paths.some((file) => !routing.removedPaths.includes(file) && /\.test\.(?:tsx?|mts)$/.test(file))) {
      throw new Error("Include the assertion's test file in the approved scope. Use a reference for an unchanged test.");
    }
    if (routing?.requirements.some((entry) => entry.skillId === "implement-accounts-boundary")) {
      const design = spawnSync(process.execPath, [join(root, "ai/skills/shared/contracts/verify-design.ts"), "before-edit"],
        { cwd: root, stdio: "inherit", timeout: 45_000 });
      if (design.status !== 0) {
        throw new Error("Review the Accounts design before opening the repair.");
      }
    }
    if (hasLegacySession) {
      throw new Error(`Session ${sessionId} already exists in the legacy session directory.`);
    }

    mkdirSync(base, { recursive: true, mode: 0o700 });
    if (realpathSync(base) !== base) {
      throw new Error("The session log directory must be inside the repository without symbolic links.");
    }

    mkdirSync(directory, { mode: 0o700 });
  } else if (!existsSync(path) || !lstatSync(path).isFile() || realpathSync(path) !== path) {
    throw new Error(`Session ${sessionId} is missing. Open it before logging or verification.`);
  }

  const verification = /^verify-(?:agents|decisions|retrospective|review|loop)$/.test(action);
  const readOnly = verification || action === "verify-output" ||
    action === "required-skills" || action === "required-checks";
  const db = new DatabaseSync(path, { readOnly });
  try {
    const journal = openSessionJournal(db, root, readOnly);
    const agent = (): string => id(args[0], "agent ID");
    const field = (index: number, label: string): string => text(args[index], label);
    if (action === "required-skills" || action === "required-checks") {
      exact(1);
      const routing = journal.routing(agent());
      const requirements = routing?.requirements
        .filter((entry) => (entry["skillFile"] === "") === (action === "required-checks"))
        .filter((entry, index, visible) => entry["verifier"] !== "journal" ||
          visible.findIndex((other) => other["skillId"] === entry["skillId"]) === index)
        .map((entry) => entry["verifier"] !== "journal" ? entry : {
          ...entry,
          inputs: routing.requirements.filter((other) => other["skillId"] === entry["skillId"] && other["input"])
            .map((other) => other["input"]),
        });
      process.stdout.write(`${JSON.stringify(routing ? { ...routing, requirements } : null, null, 2)}\n`);
      return 0;
    }

    if (action === "report" || action === "report-json" || action === "verify-output") {
      exact(0);
      const report = join(directory, "report.json");
      const publish = (json: string): void => {
        const temporary = mkdtempSync(join(directory, ".report-"));
        try {
          const jsonFile = join(temporary, "report.json");
          writeFileSync(jsonFile, json, { mode: 0o600 });
          renameSync(jsonFile, report);
        } finally {
          rmSync(temporary, { recursive: true, force: true });
        }
      };

      db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
      try {
        const info = lstatSync(report, { throwIfNoEntry: false });
        if (info && !info.isFile()) {
          throw new Error("The session output path must be a regular file.");
        }

        const currentRevision = journal.scope().length > 0 ? journal.revision() : null;
        const blockers = journal.issues(currentRevision === null ? "verify-agents" : "verify-loop");
        const json = captureSessionOutput(db, currentRevision, blockers);
        if (currentRevision !== null && currentRevision !== journal.revision()) {
          throw new Error("Scoped files changed during export. Try again on a stable revision.");
        }

        if (readOnly) {
          if (!info || !readFileSync(report).equals(Buffer.from(json, "utf8"))) {
            throw new Error("The structured session report is missing, stale, or modified. Export it again.");
          }
        } else {
          publish(json);
        }

        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }

      process.stdout.write(readOnly ? `verify-output passed for ${sessionId}.\n` : `${report}\n`);
      return 0;
    }

    if (verification) {
      if (action === "verify-review") {
        exact(1);
      } else if (action === "verify-loop") {
        exact(0);
      } else if (args.length > 1) {
        throw new Error("Pass at most one registered agent ID.");
      }

      const failures = journal.issues(action, args.length ? agent() : undefined);
      if (failures.length > 0) {
        process.stderr.write(`${failures.join("\n")}\n`);
        return 1;
      }

      process.stdout.write(`${action} passed for ${sessionId}.\n`);
      return 0;
    }

    switch (action) {
      case "open":
      case "open-notes":
        journal.initialize(sessionId, agent(), field(1, "task description"), routing?.paths ?? [], action === "open-notes", routing);
        break;
      case "register": {
        exact(4);
        const role = field(2, "participant role");
        if (role !== "support" && role !== "reviewer") {
          throw new Error("Register a support agent or reviewer.");
        }

        journal.register(agent(), id(args[1], "child agent ID"), role, field(3, "child assignment"));
        break;
      }
      case "bind-runtime":
        exact(3);
        journal.bindRuntime(agent(), id(args[1], "platform name"), text(args[2], "observed platform session ID", true));
        break;
      case "plan": {
        const skillPath = field(1, "absolute skill.md path");
        const command = field(2, "skill verifier");
        const actor = agent();
        const requirements = journal.routing(actor)?.requirements ?? [];
        const pinned = requirements.find((entry) => entry["skillFile"] === skillPath);
        const info = lstatSync(skillPath, { throwIfNoEntry: false });
        if (!skillPath.startsWith(`${root}/ai/skills/`) || !skillPath.endsWith("/skill.md") ||
            (info ? !info.isFile() || realpathSync(skillPath) !== skillPath : !pinned)) {
          throw new Error("Pass a real skill.md under the repository ai/skills directory.");
        }

        // Historical sessions retain the originally pinned path and executable.
        const skillName = info ? /^name: (\S+)$/m.exec(readFileSync(skillPath, "utf8"))?.[1] : pinned?.["skillId"];
        const name = id(typeof skillName === "string" ? skillName : undefined, "skill name");
        const required = requirements.find((entry) => entry["skillId"] === name);
        if (required && (required["skillFile"] !== skillPath || required["verifier"] !== command)) {
          throw new Error(`Use the skill file and verifier saved for ${name} in the routing plan.`);
        }

        const journalSkill = skillPath === join(root, "ai", "skills", "shared", name, "skill.md") &&
          /^(?:implement-in-loop|record-agent-session|resolve-required-skills|record-implementation-decision|record-review-round|close-agent-session|verify-structured-session-output)$/.test(name);
        if (!required && (command !== "journal" || !journalSkill)) {
          throw new Error("Use a verifier from the saved plan, or journal for a lifecycle skill.");
        }

        journal.plan(actor, name, command, args.slice(3).map((value) => text(value, "verifier input")));
        break;
      }
      case "plan-check": {
        const actor = agent();
        const name = id(args[1], "quality check ID");
        const requirement = journal.routing(actor)?.requirements.find((entry) =>
          entry["skillId"] === name && entry["skillFile"] === "");
        if (typeof requirement?.["verifier"] !== "string") {
          throw new Error(`The quality check is not in the saved plan: ${name}.`);
        }

        journal.plan(actor, name, requirement["verifier"], args.slice(2).map((value) => text(value, "verifier input")));
        break;
      }
      case "used":
      case "skipped":
        exact(3);
        journal.note(agent(), action, id(args[1], "skill name"), field(2, "execution evidence or omission reason"));
        break;
      case "decision":
        exact(5);
        journal.note(agent(), action, id(args[1], "decision ID"), field(2, "chosen approach"), field(3, "rejected alternative"), field(4, "decision rationale"));
        break;
      case "no-decisions":
        exact(2);
        journal.note(agent(), action, "none", field(1, "reason no decision was taken"));
        break;
      case "violation":
        exact(3);
        journal.note(agent(), action, id(args[1], "violation ID"), field(2, "actual violation and missing evidence"));
        break;
      case "recovered":
        exact(3);
        journal.note(agent(), action, field(1, "violation ID"), field(2, "recovery and prevention evidence"));
        break;
      case "quality":
      case "run-check":
      case "skill-check": {
        const skill = action === "quality" ? undefined : id(args[1], "skill or quality check ID");
        exact(skill ? 2 : 1);
        if (action === "run-check" && !journal.routing(agent())?.requirements.some((entry) =>
          entry["skillId"] === skill && entry["skillFile"] === "")) {
          throw new Error(`The quality check is not in the saved plan: ${skill}.`);
        }
        if (action === "run-check" && skill) {
          // Freeze the invocation list before starting a verifier process.
          journal.startQualityCheck(agent(), skill);
        }
        const files = journal.scope();
        const checked = journal.revision();
        const command = journal.checkCommand(agent(), skill);
        if (command.name === "journal") {
          throw new Error("Use the lifecycle verifier for this skill.");
        }

        const skillCommands = (): readonly { readonly executable: string; readonly args: readonly string[] }[] => {
          if (command.execution) {
            const { script, fixedArguments, invocations } = command.execution;
            if (!lstatSync(script, { throwIfNoEntry: false })?.isFile() || realpathSync(script) !== script) {
              throw new Error("The TypeScript verifier saved in the routing plan is no longer a canonical file.");
            }

            return invocations.map((args) => ({ executable: process.execPath, args: [script, ...fixedArguments, ...args] }));
          }

          return isAbsolute(command.name)
            ? [{ executable: process.execPath, args: [command.name, ...command.args] }]
            : [{ executable: "npm", args: ["run", command.name, "--", ...command.args] }];
        };
        const boundaries = journal.routing(agent())?.requirements.filter((entry) =>
          entry["skillId"] === "trace-contract-flow" && /\.(?:tsx?|mts)$/.test(String(entry["input"])))
          .map((entry) => String(entry["input"])) ?? [];
        const commands = skill
          ? skillCommands()
          : [
            { executable: "git", args: ["diff", "--check", "HEAD", "--", ...files] },
            ...(boundaries.length ? [{ executable: "npm", args: ["run", "verify:boundaries", "--", ...boundaries] }] : []),
            { executable: "npm", args: ["run", "check"] },
            { executable: "npm", args: ["run", "test:rules"] },
          ];
        const results = commands.map(({ executable, args: commandArgs }) => {
          const result = spawnSync(executable, commandArgs, { cwd: root, stdio: "inherit" });
          const recordedArguments = command.execution
            ? JSON.stringify(commandArgs.filter((argument, position) => position === 0 || files.includes(argument)))
            : commandArgs.slice(0, 2).join(" ");
          return { name: `${executable} ${recordedArguments}`, status: result.status ?? 1 };
        });
        const status = results.some((result) => result.status !== 0) ? 1 : 0;
        journal.check(agent(), command.name, checked, status, results.map((result) => `${result.name} exit=${result.status}`).join("\n"), skill);
        return status;
      }
      case "finding":
        exact(6);
        journal.finding(agent(), id(args[1], "finding ID"), field(2, "severity"), field(3, "location"), field(4, "implementer mistake"), field(5, "observed effect or reproduction"));
        break;
      case "respond":
        exact(5);
        journal.response(agent(), id(args[1], "finding ID"), field(2, "root cause"), field(3, "correction"), field(4, "prevention action"));
        break;
      case "confirm":
        exact(3);
        journal.confirm(agent(), id(args[1], "finding ID"), field(2, "recheck evidence"));
        break;
      case "verdict":
        exact(3);
        journal.verdict(agent(), field(1, "review verdict"), field(2, "review evidence"));
        break;
      case "retro-json": {
        exact(2);
        const input = field(1, "absolute retrospective JSON path");
        if (!isAbsolute(input) || dirname(input) !== directory || !input.endsWith(".json") || realpathSync(input) !== input) {
          throw new Error("Pass an absolute path to a retrospective JSON file inside this session directory without symbolic links.");
        }

        const info = lstatSync(input);
        if (!info.isFile() || info.size > 128_000) {
          throw new Error("The retrospective must be a regular JSON file under 128 KB.");
        }

        const actor = agent();
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        const retrospective = readRetrospective(decoder.decode(readFileSync(input)), sessionId, actor);
        journal.retrospective(actor, retrospective.whatWorked, retrospective.problemsOrOmissions, retrospective.nextImprovement);
        break;
      }
      case "resume":
        exact(2);
        journal.resume(agent(), field(1, "reason for resuming and the remaining work"));
        break;
      default:
        throw new Error(`Unknown session action: ${action}`);
    }

    return 0;
  } finally {
    db.close();
  }
};

try {
  process.exit(run());
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "Implementation journal action failed."}\n`);
  process.exit(1);
}
