
# UPLEVEL APPLICATION ARCHITECTURE

## Product
UPLEVEL is a multi-tenant SaaS platform for wireless retail sales performance and AI coaching.

## Technology
- Next.js App Router
- TypeScript
- Tailwind CSS
- Supabase PostgreSQL
- Supabase Authentication
- OpenAI API for AI coaching
- Vercel deployment

## Application Structure

### Public Pages
- Landing page
- Login
- Registration
- Forgot password

### Manager Portal
- Dashboard
- Team performance
- Employee profiles
- Spreadsheet uploads
- Column mapping
- KPI configuration
- Coaching recommendations
- Coaching session history
- Organization settings

### Employee Portal
- Personal dashboard
- My performance
- My goals
- AI text coach
- AI voice coach (future phase)
- Practice scenarios
- Coaching history
- Development progress

## Navigation

### Manager Navigation
- Overview
- Team
- Upload Reports
- Coaching
- Analytics
- Settings

### Employee Navigation
- My Dashboard
- My Performance
- AI Coach
- Practice
- My Progress

## Core Application Services

### Authentication Service
Use Supabase Authentication.

Support:
- Business owners
- Administrators
- Store managers
- Sales employees

### Organization Service
Every business must have isolated data.

Users may only access organizations and stores they are authorized to access.

### Spreadsheet Service
Responsibilities:
- Accept Excel and CSV files.
- Parse spreadsheet data securely.
- Detect column names.
- Suggest column mappings.
- Validate records.
- Preview imported information.
- Save approved performance records.

Never execute uploaded spreadsheet formulas.

### KPI Analysis Service
Responsibilities:
- Compare actual results against targets.
- Support percentage and numeric metrics.
- Support higher-is-better and lower-is-better metrics.
- Identify performance gaps.
- Identify strengths.
- Generate transparent coaching priorities.

### AI Coaching Service
Responsibilities:
- Retrieve authorized employee context.
- Generate personalized coaching plans.
- Conduct text-based coaching sessions.
- Run wireless customer roleplay.
- Evaluate practice responses.
- Produce session summaries.

AI requests must run through secure server-side endpoints.

### Progress Service
Responsibilities:
- Compare performance across reporting periods.
- Track completed coaching sessions.
- Display individual progress.
- Display team development trends.

Do not claim that coaching caused an improvement solely because performance increased afterward.

## Suggested Folder Structure

src/
  app/
    page.tsx
    login/
    register/
    manager/
    employee/
    api/
  components/
    dashboard/
    employees/
    uploads/
    coaching/
    ui/
  lib/
    supabase/
    spreadsheet/
    analytics/
    ai/
    validation/
  types/

supabase/
  schema.sql
  migrations/

docs/
  PROJECT_BRIEF.md
  SPREADSHEET_ANALYZER.md
  AI_COACH_BLUEPRINT.md
  APP_ARCHITECTURE.md

## Design System

Theme: Premium Dark

Colors:
- Background: Near black
- Secondary background: Charcoal
- Primary text: White
- Secondary text: Muted gray
- Success: Subtle green
- Warning: Amber
- Critical: Red

Design principles:
- Clean layouts
- Consistent spacing
- Responsive mobile-first design
- Clear performance visualizations
- Accessible contrast
- Simple navigation

## Security Requirements

- Enforce Supabase Row Level Security.
- Verify user permissions server-side.
- Restrict access by organization and role.
- Validate every uploaded file.
- Never expose service-role keys.
- Store API keys in secure environment variables.
- Do not expose private AI session data to unauthorized users.
- Do not trust client-supplied organization or employee IDs.

## Development Rules

- Build in small, testable milestones.
- Use TypeScript.
- Validate inputs on the server.
- Add automated tests for KPI calculations.
- Add tests for spreadsheet imports.
- Test role-based access.
- Use fictional sample data during development.
- Do not deploy unfinished security policies.
- Document significant architectural decisions.

## Development Milestones

1. Project scaffold.
2. Supabase connection and authentication.
3. Organization and role management.
4. Manager dashboard.
5. Employee dashboard.
6. Spreadsheet upload and mapping.
7. KPI analysis engine.
8. AI text coaching.
9. Coaching history.
10. Performance comparisons.
11. Security and testing.
12. Voice coaching integration.
