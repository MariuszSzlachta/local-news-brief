---
name: select-agent-runtime
description: Load this skill when selecting the configured model and reasoning effort for a delegated repository role.
---

# Select an Agent Runtime

## Hard Rules

- Do not choose a fallback model or effort when the required profile cannot be applied. Stop that dispatch and report the unsupported setting or role.
- Do not put resolved profile values in prompts, tracked files, or journal reports. Consume the private JSON at the launch boundary and use both settings.
- Do not send role instructions, participant IDs, or runtime profile settings as one interchangeable value. Launch with the selected settings, pass the role instructions and journal IDs, then bind the actual platform session ID if the platform returns it.

## Naming & File Contracts

| Role | Profile ID | Assignment |
|---|---|---|
| Architecture | `architect` | Planning and architecture review. |
| Code review | `code-review` | Bullet and final code review. |
| Implementation | `implementer` | Implementation and documentation. |
| Local configuration | `.env.agent-runtime.local` | Use `AI_<ROLE>_MODEL` and `AI_<ROLE>_EFFORT`, with uppercase underscore-separated role names. Exported variables take precedence. |

## Canonical Pattern

### 1. Resolve the profile before launching a reviewer

```bash
# ❌ ANTI-PATTERN — leaking a resolved profile into an artifact.
# [Privacy] The profile belongs in launcher arguments and private process data.
npm run --silent agent:runtime -- code-review > reviewer-profile.json
```

```bash
# ✅ CANONICAL — the launcher reads private JSON and applies model and effort.
npm run verify:agent-runtime
npm run --silent agent:runtime -- code-review
```

Pass the reviewer instructions and registered IDs separately. Use the same
configured profile for rechecks. When the platform returns a session ID, record
it verbatim using `bind-runtime "$SESSION" "$AGENT" "$PLATFORM" "$PLATFORM_SESSION_ID"`
while the participant is open.
