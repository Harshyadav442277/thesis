// How a mail leaves: a Gmail account with an app password, or Resend with a verified domain. Both come from the
// server's settings. Returns null when neither is set. The underscore keeps this from being a web address.

export function mailer(env = process.env, send = fetch) {
  if (env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
    return async ({ to, subject, text, unsubscribe }) => {
      const { default: nodemailer } = await import("nodemailer");
      // Google shows the app password in groups of four; the spaces are not part of it.
      const transport = nodemailer.createTransport({
        service: "gmail",
        auth: { user: env.GMAIL_USER.trim(), pass: env.GMAIL_APP_PASSWORD.replace(/\s/g, "") },
      });
      await transport.sendMail({
        from: `Thesis alerts <${env.GMAIL_USER.trim()}>`, to, subject, text,
        ...(unsubscribe ? { list: { unsubscribe } } : {}),
      });
    };
  }
  if (env.RESEND_API_KEY && env.ALERT_EMAIL_FROM) {
    return async ({ to, subject, text }) => {
      const response = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: env.ALERT_EMAIL_FROM, to: [to], subject, text,
          html: `<pre style="white-space:pre-wrap">${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</pre>`,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    };
  }
  return null;
}
