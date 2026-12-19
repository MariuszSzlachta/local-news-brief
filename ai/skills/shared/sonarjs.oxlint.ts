// Load only S3776. Other SonarJS rules can require APIs absent from TypeScript 7.0.
import { rule } from "eslint-plugin-sonarjs/cjs/S3776/rule.js";

export default { rules: { "cognitive-complexity": rule } };
