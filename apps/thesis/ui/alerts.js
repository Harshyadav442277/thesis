// "Get email alerts": sign up with an address, and end it from the link in any alert.
import { $, open } from "/views.js";

const say = (message) => ($("alerts-note").textContent = message);

async function post(action, body) {
  const response = await fetch(`/api/alerts?do=${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const out = await response.json().catch(() => ({}));
  say(out.message ?? out.error ?? "That did not work. Try again later.");
}

/** What a link from a mail asks to see. */
function fromLink() {
  const query = new URLSearchParams(location.search);
  const state = query.get("alerts");
  if (!state) return;
  history.replaceState(null, "", location.pathname);
  open($("alerts-dialog"));
  if (state === "on") say("Confirmed. You will get an email when the price moves fast.");
  else if (state === "bad") say("That link no longer works. Sign up again below.");
  else if (state === "stop") {
    $("alerts-form").hidden = true;
    $("alerts-stop").hidden = false;
    $("alerts-stop").addEventListener("click", async () => {
      $("alerts-stop").disabled = true;
      await post("unsubscribe", { id: query.get("id"), t: query.get("t") });
    });
  }
}

export function initAlerts() {
  for (const button of document.querySelectorAll("[data-alerts]")) {
    button.addEventListener("click", () => open($("alerts-dialog")));
  }
  $("alerts-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const { email, ticker } = $("alerts-form").elements;
    $("alerts-send").disabled = true;
    say("Sending…");
    await post("subscribe", { email: email.value, ticker: ticker.value }).catch(() => say("No connection. Try again."));
    $("alerts-send").disabled = false;
  });
  fromLink();
}
