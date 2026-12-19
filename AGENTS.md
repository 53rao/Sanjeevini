<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## InvasiveTrace project rules

- Read `idea.md` and `progress.md` before implementation. Work on one phase at a time and report at phase boundaries.
- Never ask for, print, store, or commit AWS secrets. Use the `invasivetrace` SSO profile; never commit `.env*`, keys, credentials, or `cdk.out`.
- Ask before filling missing account-specific values such as account ID, emails, Bedrock model ID, or deployment URL. Never guess a Bedrock model ID.
- Create AWS infrastructure only with CDK. Do not deploy or bootstrap without explicit user authorization. SNS email confirmations and Amplify GitHub connection are the only planned manual AWS actions.
- Keep Lambdas on Python 3.12, CDK and Next.js on TypeScript. Prefer pay-per-request and avoid always-on infrastructure.
- At each completed phase, update `README_DEV.md`; phase commits use `phase N: summary`.
- For frontend work, use the installed `frontend-design` skill and the design brief in `idea.md` section 5. Do not apply it to infrastructure or backend code.
