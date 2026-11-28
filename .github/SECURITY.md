# Security Policy

## Supported Versions
| Version | Supported |
|---|---|
| latest (`main`) | ✅ |

## Reporting a Vulnerability
Please **do not** open a public issue for security vulnerabilities. Instead,
report them privately:

- Email **edy.cu@live.com**, or
- Use GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) (Security → Report a vulnerability).

You'll get an acknowledgment within 48 hours and a resolution timeline after
triage. Please give us a reasonable window to patch before public disclosure.

## What is enforced, and tested
- Sealing a stall requires a logged-in redditor (the route returns 401 otherwise).
- Playtest-only tools (settle now, TEST stalls) run only in a hard-coded allowlist of playtest subreddits, and only
  with a moderator setting on; in any other subreddit they refuse and write nothing.
- A player's rules stay hidden until the nightly close; the night's seed is committed (keccak256) when its post is
  created and revealed only after the close.

These are covered by route-level tests in `src/server/__tests__/permissions.test.ts` and `market.test.ts`.
