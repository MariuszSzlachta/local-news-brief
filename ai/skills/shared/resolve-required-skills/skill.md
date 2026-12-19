---
name: resolve-required-skills
description: Load this skill when selecting the instruction files for an approved implementation scope before editing.
---

# Resolve Required Skills

## Hard Rules

- Do not guess the operation IDs or broaden the scope. Use the approved operation names and canonical absolute paths.
- Do not hand executable checks to the coding agent as design instructions. Use the default instruction preview before editing. The architect can request the separate check preview when preparing verification inputs.
- Do not change operations or paths between the preview and the session opening. Declare approved deletions with `--remove=<absolute-path>` in both.

## Naming & File Contracts

| Role | File or identifier | Naming convention |
|---|---|---|
| Operation | `--operation=<operation-id>` | Use the exact kebab-case ID from the approved change. |
| Instruction | `ai/skills/<area>/<name>/skill.md` | Load only the files returned for the participant. |
| Saved scope | Session journal | Recover the participant's saved instruction list by session and agent ID. |

## Canonical Pattern

### 1. Preview and open the same mapper scope

```bash
# ❌ ANTI-PATTERN — this is the architect's check inventory.
# [Stage] The coding preview would expose execution details at the wrong stage.
npm run verify:skill-routing -- --checks --operation=map-boundary-dto "$ABSOLUTE_MAPPER"
```

```bash
# ✅ CANONICAL — reuse the same operation and path from preview to session.
npm run verify:skill-routing -- --operation=map-boundary-dto "$ABSOLUTE_MAPPER"
npm run session:log -- open "$SESSION" "$IMPLEMENTER" "$TASK" \
  --operation=map-boundary-dto "$ABSOLUTE_MAPPER"
npm run session:log -- required-skills "$SESSION" "$IMPLEMENTER"
```

The preview shows instruction paths. The journal keeps the scoped checks for
verification after implementation. Record use of this instruction with
`journal` evidence in the participant's session.
