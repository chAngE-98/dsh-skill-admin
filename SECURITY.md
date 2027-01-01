# Security Policy

Skill Admin is a free convenience tool provided **as is** (see [SUPPORT.md](SUPPORT.md)). Security reports are reviewed on a best-effort basis; there is no SLA, guarantee of a fix, or bug bounty.

## Supported versions

Only the latest published release receives security fixes.

| Version | Supported |
| --- | --- |
| 0.3.x (latest) | Yes |
| Older versions | No |

## Reporting a vulnerability

**Please do not report security vulnerabilities in public GitHub issues.**

1. **Preferred — GitHub Private vulnerability reporting:** open
   <https://github.com/chAngE-98/dsh-skill-admin/security/advisories/new>
   (or the repository's **Security** tab → **Report a vulnerability**). The report is visible only to you and the maintainer until an advisory is published.
2. **Alternative — email:** `2559804637@qq.com` with the subject `[security] dsh-skill-admin`.

Please include:

- a description of the issue and its impact;
- the Skill Admin version, DeepSeek Harness version, and OS where you reproduced it;
- minimal reproduction steps or a proof of concept;
- any suggested fix or mitigation.

Do not include real secrets, API keys, or third-party private data in a report. Please allow a reasonable amount of time to investigate and ship a fix before publicly disclosing the issue; we can coordinate disclosure through the GitHub advisory.

## What is in scope

Please report vulnerabilities in **this plugin's own code**, for example:

- path traversal, unsafe file handling, or writes/deletes outside the intended skill/source/trash/staging boundaries;
- SSRF, redirect bypass, allowlist bypass, or credential/token leakage in the upstream resolvers (GitHub, skills.sh, ClawHub);
- bypasses of the plugin's workspace gating or Hook version/arming guards;
- XSS or injection in the Skills panel or Host JSON API;
- unsafe handling of untrusted upstream snapshots or install sources.

Out of scope:

- vulnerabilities in DeepSeek Harness itself — report those to the DeepSeek Harness project;
- vulnerabilities in third-party skills, upstream repositories, or marketplaces — report those to their maintainers;
- the intentional design that enabled Hooks run the skill's own scripts with your user permissions and **without a sandbox**, or that upstream skill content is untrusted data you choose to install/update. A bypass of the plugin's own guards is in scope; the behavior of a skill you explicitly enabled is not.

## Safe harbor

Good-faith security research is welcome. We will not pursue legal action for research that stays in scope, avoids privacy violations, service disruption, and data destruction, and gives us a reasonable opportunity to fix the issue before public disclosure. Do not test against other users' accounts or systems, and do not violate the terms of the upstream services you use while researching.

## Related documents

- [SUPPORT.md](SUPPORT.md) — usage boundaries and disclaimers
- [CHANGELOG.md](CHANGELOG.md) — release history
