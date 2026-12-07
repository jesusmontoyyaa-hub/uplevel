# 0012: Manager and employee dashboards

**Status:** accepted (Milestone 6). Decisions 21-30 in `docs/DECISIONS.md` were
approved by the product owner, with clarifications to D3, D4 and D6.

## Context
Milestone 5 saves results from imported sales reports. Managers now need a
team overview and a profile for each employee, and employees need a page that
shows only their own progress, in encouraging wording. The KPI engine
(ADR 0009) already decides how a single KPI is classified and which coaching
priorities matter most; the dashboards must reuse it rather than invent new
rules, and must never show anyone data the database wouldn't give them.

## Decision

### Where the logic lives
- **`src/lib/dashboard`** is pure (no database, clock, randomness or network)
  and may import only its own files and the KPI engine. A guard test enforces
  this. It groups results by employee and store, works out each employee's
  overall status, counts the team, and builds the history grid.
- **`src/server/dashboard`** loads data with the **signed-in user's** Supabase
  client only, so Row Level Security decides what comes back. It never uses
  the admin (secret-key) client.
- **Screens** (`src/components/dashboard`, the manager overview, the employee
  profile and the employee's `/me` page) only display what those two layers
  produce. No new chart library: bars are plain HTML with the number written
  next to them, so screen readers and phones get the same information.

### Rules (D1-D10)
1. **One reporting period at a time**, exactly as imported (start and end
   dates). The newest visible period is the default; a picker lists up to 24
   others. Periods of different lengths are never added together.
2. **The target saved with each result** is used. Today's goals are never
   looked up for old results. A result without a target is "No target".
3. **Overall status** uses only enabled KPIs with a valid result and a usable
   saved target: Needs Attention if any of them needs attention, otherwise On
   Track if any is on track, otherwise At/Above Target. If none can be
   evaluated, "Not enough data". KPIs without a target still count in the
   "x of y KPIs" note but don't decide the status. It is not a score.
4. **An employee with results at two stores appears once per store**, and each
   store's results are analysed separately; nothing is combined.
5. **No leaderboards.** The team table is sorted by name. Employees never see
   coworkers.
6. **History shows six periods of the same kind** (for example six months),
   ending at the selected one. A period with no results is shown as
   "No results" instead of being skipped, so gaps are visible.
7. **No new dependencies.**
8. **Disabled KPIs are left out of the analysis.** They appear in the history
   (marked "Disabled KPI") only when they have results.
9. **Top three coaching priorities** come from the KPI engine, with its
   factual explanations. A "Start coaching" button arrives in Milestone 7.
10. **Filters:** period and store for everyone; admins and owners also get
    market. Filters live in the address (URL) and only narrow what the
    database already allows: an unknown or hidden store or market is ignored.

### Finding the periods without a migration
PostgREST can't ask for "distinct periods", so the server lists them with
small pages ordered newest first, each starting after the last period seen
(keyset paging), up to 24 periods. No database change was needed.

### Security
- Managers see results only at stores they're assigned to; owners and admins
  see the whole business; employees see only their own results. All three are
  existing RLS rules, now covered by dashboard-specific API and browser tests.
- An employee profile that RLS hides (for example, someone at another store)
  returns "not found" — the page doesn't reveal whether the person exists.
- Someone with results at your store whose roster entry you can't see (they
  moved store) is listed as "Not on your roster", with no profile link.
- Coaching summaries on a profile come from the existing summary columns.
  Private transcripts are never loaded (privacy guard test).

## Consequences
- Dashboards always agree with the KPI engine's rules and with RLS.
- Trends across periods, comparisons and exports are left for Milestone 8.
- Each page load re-reads the current period's results. That's fine at
  current sizes (tens of employees); larger businesses may need summary tables
  later, which would be a separate, reviewed migration.
