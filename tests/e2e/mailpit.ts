/**
 * Reads emails from the local Supabase test inbox (Mailpit). Nothing here
 * sends real email: local Supabase captures every message.
 */
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

type Summary = { ID: string; Subject: string; Created: string };

export async function waitForEmailLink(to: string, opts: { subject: RegExp; linkIncludes: string; after?: Date }): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    if (res.ok) {
      const body = (await res.json()) as { messages?: Summary[] };
      const match = (body.messages ?? [])
        .filter((m) => opts.subject.test(m.Subject))
        .filter((m) => !opts.after || new Date(m.Created) >= opts.after)
        .sort((a, b) => b.Created.localeCompare(a.Created))[0];
      if (match) {
        const message = (await (await fetch(`${MAILPIT}/api/v1/message/${match.ID}`)).json()) as { HTML?: string; Text?: string };
        const hrefs = [...(message.HTML ?? "").matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
        const textLinks = [...(message.Text ?? "").matchAll(/https?:\/\/\S+/g)].map((m) => m[0]);
        const link = [...hrefs, ...textLinks].find((href) => href.includes(opts.linkIncludes));
        if (link) return link;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No email to ${to} matching ${opts.subject} with a link containing ${opts.linkIncludes}`);
}
