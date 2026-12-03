# Pilot session and emergency revocation (S07)

Status: candidate procedure; rehearsal and owner/auditor acceptance required.

- Individually assigned verified operator and administrator accounts; no shared browser profile or credentials. Lock screens when unattended. Administrator uses enrolled TOTP.
- Preserve Firebase Hosting's __session cookie, HttpOnly, SameSite=Strict, Secure on HTTPS, maximum age 12 hours. Ordinary logout clears the browser cookie and Firebase client sign-in, not other copies of an issued Firebase session.
- Suspected loss or compromise: the authorized incident owner records an incident ID, UTC time and affected account (restricted log); pause affected merchant intake if needed. In the approved Firebase project, disable the affected account and revoke its refresh tokens using the authorized Firebase Admin SDK workflow. Never put credentials in tickets, source or chat. If merchant assignment is revoked, verify role storage no longer grants the account access. For admin compromise, review MFA and admin UID configuration before re-enabling.
- Rehearse in staging with a synthetic account: confirm login, logout, anonymous reload, emergency revocation and denial of a previously issued cookie on the next request after Firebase confirms revocation. Confirm unaffected customer access. Record candidate SHA, redacted timestamped evidence and verifier.
- Do not claim individual-cookie invalidation on ordinary logout. If risk or rehearsal requires it, obtain owner approval for server-side per-session revocation or reduced privileged lifetime. No production revocation has been performed by this implementation.
