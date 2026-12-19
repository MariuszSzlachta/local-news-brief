import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

const root = realpathSync(process.cwd());
const [rule, skill, command, ...extra] = process.argv.slice(2);

const isUnder = (file: string, directory: string): boolean =>
  isAbsolute(file) && resolve(file) === file && file.startsWith(`${root}/${directory}/`);

const verify = (): number => {
  if (!rule || !skill || !command || extra.length > 0 || !isUnder(rule, "ai/rules") ||
    !isUnder(skill, "ai/skills") || !rule.endsWith(".md") || !skill.endsWith("/skill.md") ||
    !/^verify:[a-z0-9-]+$/.test(command)) {
    process.stderr.write("Pass an absolute rule file, an absolute skill.md, and a verify:* npm script.\n");
    return 2;
  }

  try {
    if (realpathSync(rule) !== rule || realpathSync(skill) !== skill) {
      return 1;
    }

    const ruleText = readFileSync(rule, "utf8");
    const skillText = readFileSync(skill, "utf8");
    const task = new RegExp(String.raw`\bnpm run ${command}(?=\s|\x60|$)`);
    const script = spawnSync("npm", ["pkg", "get", `scripts.${command}`], { cwd: root, encoding: "utf8" });
    const verifier = /^"node \\"\$PWD\/([a-z0-9/.-]+\.ts)\\"(?: [a-z0-9-]+)*"\s*$/i.exec(script.stdout)?.[1];
    if (script.status === 0 && skillText.includes(`$PWD${rule.slice(root.length)}`) &&
      task.test(ruleText) && task.test(skillText) && verifier &&
      realpathSync(`${root}/${verifier}`) === `${root}/${verifier}` && lstatSync(`${root}/${verifier}`).isFile()) {
      return 0;
    }
  } catch {
    process.stderr.write("Could not read the rule, skill, or package manifest.\n");
    return 1;
  }

  process.stderr.write("The rule, skill, and declared TypeScript verifier must reference each other.\n");
  return 1;
};

process.exit(verify());
