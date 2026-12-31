// Sign in, plan and credits, gifts and top-ups, shown inside the settings sheet.
import {api, session} from "./api.js";
import {el} from "./app.js";

export function accountSection({t, explain, onSignedIn, onSignedOut}) {
  const status = el("p", {className:"status", role:"status"});
  const fail = (error) => { status.textContent = explain(error); };
  const run = (operation) => async (event) => {
    event?.preventDefault();
    status.textContent = "";
    try { await operation(event); } catch (error) { fail(error); }
  };
  const input = (props) => el("input", {ariaLabel:props.placeholder, ...props});
  const button = (label, onclick, type = "button", className = "") => el("button", {type, className, textContent:label, onclick});

  if (!session.token) {
    const name = input({placeholder:t("name"), maxLength:80, autocomplete:"name"});
    const email = input({placeholder:t("email"), type:"email", autocomplete:"email", required:true});
    const password = input({placeholder:t("password"), type:"password", autocomplete:"current-password", required:true});
    const authenticate = (action) => run(async () => {
      const data = await api(`/api/auth/${action}`, {json:{name:name.value, email:email.value, password:password.value}});
      session.set(data.token);
      onSignedIn();
    });
    return el("section", {className:"settings"},
      el("p", {textContent:t("signInFirst")}),
      el("form", {onsubmit:authenticate("login")}, name, email, password,
        el("div", {className:"pair"}, button(t("login"), null, "submit", "primary"), button(t("register"), authenticate("register")))),
      status);
  }

  const summary = el("p", {className:"summary", dir:"auto"});
  const plans = el("div", {className:"list"});
  const topups = el("div", {className:"list"});
  const code = input({placeholder:t("giftCode"), maxLength:64, required:true});
  const amount = input({placeholder:t("amount"), type:"number", min:"1", max:"1000000000", required:true});
  const reference = input({placeholder:t("reference"), maxLength:200});
  const current = input({placeholder:t("currentPassword"), type:"password", autocomplete:"current-password", required:true});
  const next = input({placeholder:t("newPassword"), type:"password", autocomplete:"new-password", required:true, minLength:8});
  const line = (text) => el("div", {className:"row"}, el("span", {textContent:text, dir:"auto"}));
  const billing = el("div", {className:"list"});
  const security = el("div");

  async function refresh() {
    const [me, usage, config, mine] = await Promise.all(["/api/me", "/api/usage", "/api/config", "/api/topups"].map((path) => api(path)));
    const owner = me.role === "owner";
    const lines = [`${me.name} · ${me.email}`, `${t("plan")}: ${usage.planName}`];
    if (owner) lines.push(t("unlimited"));
    else {
      lines.push(`${t("credits")}: ${usage.points}`,
        `${t("messagesLeft")}: ${usage.remainingToday}/${usage.limit} · ${t("imagesLeft")}: ${usage.imagesLeft}`,
        `${t("beyond")}: ${usage.textCost} / ${t("perMessage")} · ${usage.imageCost} / ${t("perImage")}`);
      if (usage.expiresAt) lines.push(`${t("expires")}: ${usage.expiresAt.slice(0, 10)}`);
    }
    summary.textContent = lines.join("\n");
    billing.classList.toggle("hidden", owner);
    security.classList.toggle("hidden", owner);
    plans.replaceChildren(...(owner ? [] : [el("h4", {textContent:t("plans")}), ...config.plans.map((plan) => line(
      `${plan.name}: ${plan.daily_limit} ${t("perDayMessages")} · ${plan.daily_images} ${t("perDayImages")}${plan.days ? ` · ${plan.days} ${t("days")}` : ""}${plan.price && plan.price !== "0" ? ` · ${plan.price}` : ""}`))]));
    topups.replaceChildren(...(mine.length ? [el("h4", {textContent:t("topups")})] : []),
      ...mine.map((row) => line(`${row.amount} · ${row.status} · ${row.created_at}`)));
    support.href = config.supportUrl || "#";
    support.classList.toggle("hidden", !config.supportUrl);
  }

  const support = el("a", {target:"_blank", rel:"noopener noreferrer", textContent:t("support")});
  billing.append(
    el("form", {onsubmit:run(async () => {
      await api("/api/gifts/redeem", {json:{code:code.value.trim()}});
      status.textContent = t("done");
      code.value = "";
      await refresh();
    })}, code, button(t("redeem"), null, "submit")),
    el("form", {onsubmit:run(async () => {
      await api("/api/topups", {json:{amount:Number(amount.value), reference:reference.value.trim()}});
      status.textContent = t("requestSent");
      amount.value = reference.value = "";
      await refresh();
    })}, el("strong", {textContent:t("topup")}), amount, reference, button(t("submit"), null, "submit")),
    topups);
  security.append(el("details", {}, el("summary", {textContent:t("changePassword")}), el("form", {onsubmit:run(async () => {
    const data = await api("/api/me/password", {json:{current:current.value, password:next.value}});
    session.set(data.token);
    current.value = next.value = "";
    status.textContent = t("done");
  })}, current, next, button(t("saveChanges"), null, "submit"))));

  refresh().catch(fail);

  return el("section", {className:"settings"},
    el("h3", {textContent:t("account")}), summary, plans, billing, security, status, support,
    button(t("logout"), () => {
      if (!window.confirm(t("confirmLogout"))) return;
      session.set("");
      onSignedOut();
    }));
}
