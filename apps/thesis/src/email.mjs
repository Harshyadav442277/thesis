// One email through Resend. The address and key are never printed: an error is reported by its code and name only,
// because Resend's message can quote the address.

const html = (text) => `<pre style="font:14px/1.5 sans-serif;white-space:pre-wrap">${text
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</pre>`;

export async function sendEmail({ apiKey, from, to }, { subject, text, id }, send = fetch) {
  try {
    const response = await send("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": id },
      body: JSON.stringify({ from, to: [to], subject, text, html: html(text) }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) return { ok: true };
    const body = await response.json().catch(() => ({}));
    return { ok: false, why: `HTTP ${response.status}${typeof body.name === "string" ? ` ${body.name}` : ""}` };
  } catch (err) {
    return { ok: false, why: err.name };
  }
}
