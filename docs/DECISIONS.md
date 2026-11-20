# UPLEVEL Product Decisions

Confirmed by the product owner before Milestone 1 (2026-11-20). These are
requirements: the database schema and security tests enforce them.

| # | Decision | Where it is enforced |
|---|----------|----------------------|
| 1 | **Store managers** see only their assigned stores and the employees in them. Owners and admins see the whole organization. | `store_assignments` table, `app.can_manage_store()`, RLS policies; tests `003_store_manager_scope` |
| 2 | **Coaching transcripts are private by default.** Owners, admins and managers never get automatic access. An employee can explicitly share one session with one person who manages them, and revoke it. Managers can always see completion, topics, skill assessments and progress summaries. | `coaching_messages` (private) vs `coaching_sessions` (summary), `transcript_shares`, `share_coaching_transcript()`; tests `005_coaching_transcripts` |
| 3 | **Classifications:** at least 100% of target = *At/Above Target*, 90–99.99% = *On Track*, below 90% = *Needs Attention*. Thresholds are configurable per business and per KPI. Lower-is-better KPIs compare in reverse. | `organizations.*_threshold_pct`, `metric_definitions.*_threshold_pct`, `metric_definitions.direction` |
| 4 | **Uploaded spreadsheets** are kept for 30 days, then deleted automatically. Earlier manual deletion is allowed. Validated performance records are kept separately under the business's own retention policy. | `performance_uploads.file_expires_at` (set by the database, max 30 days), `mark_upload_file_deleted()`, `organizations.performance_retention_months`; tests `007_uploads_and_storage` |
| 5 | **Multiple business memberships:** one login can belong to several businesses, with a different role in each, and an organization switcher. Data stays strictly separated. | `organization_members` (one role per business), organization in the URL; tests `008_multi_org_membership` |
| 6 | **Billing:** no Stripe or subscriptions in the MVP. Monetization comes after pilot validation. | Nothing built. The schema leaves room for a later `subscriptions` table. |

## Additional decisions made during Milestone 1

These follow from the product requirements. Change them here first if you disagree.

- **Roles:** `owner`, `admin`, `manager`, `employee`. "Business Administrator" in the brief covers both owner and admin. Only owners can create admins or co-owners; nobody can change their own role; every business always keeps at least one owner.
- **Who configures KPIs:** KPI definitions and organization-wide goals are set by owners and admins. Managers can set store and employee goals for their own stores.
- **Who creates stores:** owners and admins only.
- **Joining a business:** owners sign up and create the business. Everyone else joins only through an emailed invitation, which must be accepted from the same, verified email address.
- **Percent values** are stored on a 0–100 scale (`45.5` means 45.5%).
