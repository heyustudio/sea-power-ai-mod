# Credentials, local authority and proprietary data

- Never paste keys/tokens in commits, issues, PRs or logs. Keep `.env` local; use placeholders in `.env.example`. Review staged paths and content before committing. The Python MVP's repository guard is preserved in the archive and is not an active CI check.
- Do not upload `.env`, game DLLs/assets, native mission copies, saves, private raw traces or local reference props to CI/artifacts/releases. A private GitHub repository is not a reason to store credentials there.
- If a secret is exposed, revoke/rotate it first and notify the owner privately; deleting a file or rewriting a commit is not sufficient. Do not create an issue containing the secret itself.
- Keep the companion on loopback. The game bridge authenticates the link and bounds frame sizes; command admission checks current unit ownership and match identity. Do not expose arbitrary code execution or reflection endpoints.
- Keep model credentials outside the Unity process. Treat scenario messages and model outputs as untrusted data; neither may change permissions, evaluator rules or secret destinations.
- Never silently deploy, replace a loader/proxy, change Proton options or touch user saves. Installation, game tests and rollback need explicit scope and permission.
- Keep CI least-privilege, without cloud/game credentials and without paid evaluation jobs. Do not use `pull_request_target` to execute untrusted PR code.

Use private owner-to-contributor contact for sensitive reports. If GitHub private vulnerability reporting is enabled later, use it; do not assume the feature is already available.
