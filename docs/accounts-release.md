# Accounts acceptance before beta

Publishing the source as a development preview does not require full Accounts
acceptance. Keep public registration closed. Before the first beta or any
live deployment, complete the formal acceptance review on the release
candidate. A timeout, an unavailable environment or an unreproduced outcome
remains an evidence gap. Resume from the last verified observation and rerun
only affected checks during investigation. Run the full gate for sign-off.

Run `npm run verify:accounts-review` on the candidate to execute the technical checks and list outstanding evidence. The [release register](../ai/skills/shared/contracts/accounts-obligations.json) owns the requirements and links to the independently reviewed observations. Use `npm run verify:design -- review` to inspect evidence gaps without rerunning the test suites.

Before releasing Accounts, run `npm run verify:accounts-acceptance` on the candidate. The command requires the technical suites and current independent proof for the release register. Technology checks and local synthetic tests can pass while independent evidence remains outstanding.

## A3 before beta

A3 remains an open P0. Before acceptance, scope verification from its register entry for registration and reissue, confirmation, recovery code delivery, password reset, sign-in, and sign-out. Use synthetic accounts and an authorized isolated environment. Record durable state before each attempt, immediately afterward, and after retry. Document unavailable conditions as evidence gaps.

Have an independent reviewer confirm the observations on the candidate revision. The release verifier binds each approved observation to its exact evidence path and scoped review. Record the proof in the register and rerun full acceptance. Keep A3 open while any required observation or environment is unavailable.
