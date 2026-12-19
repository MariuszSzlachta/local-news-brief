import { realpathSync } from "node:fs";
import { resolveSkillRouting } from "#skill-routing";

const run = (): number => {
  try {
    const args = process.argv.slice(2);
    const previewChecks = args[0] === "--checks";
    const routing = resolveSkillRouting(realpathSync(process.cwd()), previewChecks ? args.slice(1) : args);
    const requirements = routing.requirements
      .filter(({ skillFile, verifier, role }) =>
        role === "implementer" && (previewChecks ? verifier !== "journal" : skillFile.length > 0))
      .filter((entry, index, visible) => entry.verifier !== "journal" ||
        visible.findIndex(({ skillId }) => skillId === entry.skillId) === index);
    process.stdout.write(`${JSON.stringify({ ...routing, requirements }, null, 2)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
};

process.exit(run());
