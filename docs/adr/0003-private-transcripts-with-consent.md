# 0003: Private transcripts with per-session consent

**Status:** accepted (Milestone 1)

## Context
Employees should experience coaching as development, not surveillance
(product decision 2). Managers still need to know coaching is happening and
what it covered.

## Decision
- Manager-visible results live on `coaching_sessions`. The conversation lives
  in `coaching_messages`, readable only by the employee.
- `transcript_shares` records explicit consent: one session, one recipient who
  currently manages the employee, revocable.
- Employees cannot write AI replies or session results; the server writes them
  after calling the AI (Milestone 7), using the server-only client after its
  own permission checks.

## Consequences
- Owners and admins have no "see everything" override for transcripts. Legal
  or compliance access, if ever needed, is a future product decision.
- The AI must write `progress_summary` and the other summary fields without
  quoting the conversation. Milestone 7 adds prompt rules and tests for this.
