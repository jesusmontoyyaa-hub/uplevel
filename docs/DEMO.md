# Private demo (local Supabase only)

A way to look at UPLEVEL on a phone without deploying anything. Everything
runs against a **local** Supabase; the demo script refuses any other address.
All data is invented and uses example.com emails.

## Steps

1. Start the local database: `pnpm exec supabase start`.
2. Put the local values from `pnpm exec supabase status` in `.env.local`
   (see `.env.example`). Set `SITE_URL` to the address you'll open on the
   phone (an `https://` address makes sign-in cookies Secure).
3. Build and start the app: `pnpm build && pnpm start`.
4. Add the demo business:
   `DEMO_PASSWORD='a-long-demo-password' pnpm demo:seed`
5. Make port 3000 reachable from the phone, for example on the same Wi-Fi
   (`http://<computer IP>:3000`) or through a private or temporary tunnel.

## Sign-ins

| Email | Role | Sees |
|---|---|---|
| demo.owner@example.com | Owner | Both stores, settings, imports |
| demo.manager@example.com | Store manager | Main Street only |
| demo.employee@example.com | Employee | Ava Rivera's own results only |

The demo business "Sunset Wireless (Demo)" has two stores, seven employees
(one with no results yet, one who worked at both stores), four enabled KPIs,
one disabled KPI, and results for June to November 2026, with October missing
for Ava to show how history gaps appear.

## Notes

- Anyone with the link still has to sign in; use a long demo password and
  don't reuse a real one.
- A tunnel link is public while it runs. Stop the tunnel when you're done.
- Re-running the script only resets the demo passwords.
