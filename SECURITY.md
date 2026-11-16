# Credentials, local authority and proprietary data

- Never paste keys/tokens in commits, issues, PRs or logs. Keep `.env` local; use placeholders in `.env.example`. The repository guard checks for accidentally tracked secret paths and exact local secret values, but is not a complete secret-scanning product.
- Do not upload `.env`, game DLLs/assets, native mission copies, saves, private raw traces or local reference props to CI/artifacts/releases. A private GitHub repository is not a reason to store credentials there.
- If a secret is exposed, revoke/rotate it first and notify the owner privately; deleting a file or rewriting a commit is not sufficient. Do not create an issue containing the secret itself.
- The eventual local service should bind to loopback, authenticate commands with a per-run token, enforce payload/rate/ownership/lifecycle limits and expose no arbitrary code/reflection endpoint. Its design remains an issue, not implemented security behavior.
- Keep model credentials outside the Unity process. Treat scenario messages and model outputs as untrusted data; neither may change permissions, evaluator rules or secret destinations.
- Never silently deploy, replace a loader/proxy, change Proton options or touch user saves. Installation, game tests and rollback need explicit scope and permission.
- Keep CI least-privilege, without cloud/game credentials and without paid evaluation jobs. Do not use `pull_request_target` to execute untrusted PR code.

Use private owner-to-contributor contact for sensitive reports. If GitHub private vulnerability reporting is enabled later, use it; do not assume the feature is already available.
