// Sign in, gifts, top-ups and the owner dashboard, shown inside the settings sheet.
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

  const summary = el("p", {dir:"auto"});
  const topups = el("div", {className:"list"});
  const owner = el("div", {className:"list"});
  const code = input({placeholder:t("giftCode"), maxLength:64, required:true});
  const amount = input({placeholder:t("amount"), type:"number", min:"1", max:"1000000000", required:true});
  const reference = input({placeholder:t("reference"), maxLength:200});
  const line = (text, ...buttons) => el("div", {className:"row"}, el("span", {textContent:text, dir:"auto"}), ...buttons);

  async function refresh() {
    const me = await api("/api/me");
    summary.textContent = `${me.name} · ${me.email} · ${me.plan} · ${me.points} ${t("points")}`;
    const mine = await api("/api/topups");
    topups.replaceChildren(...(mine.length ? [el("h4", {textContent:t("topups")})] : []),
      ...mine.map((row) => line(`${row.amount} · ${row.status} · ${row.created_at}`)));
    if (me.role === "owner") await refreshOwner();
  }

  const ownerAction = (path, json) => run(async () => {
    const data = await api(path, {json});
    status.textContent = data?.message || "OK";
    await refreshOwner();
  });

  async function refreshOwner() {
    const [users, requests, logs] = await Promise.all([api("/api/admin/users"), api("/api/admin/topups"), api("/api/admin/audit")]);
    const giftCode = input({placeholder:t("giftCode"), maxLength:64, required:true});
    const points = input({placeholder:t("points"), type:"number", min:"0", max:"1000000000", value:"0"});
    const plan = el("select", {ariaLabel:"plan"}, el("option", {value:"", textContent:"—"}), el("option", {value:"pro", textContent:"pro"}));
    owner.replaceChildren(
      el("h3", {textContent:t("owner")}),
      button(t("refresh"), run(refreshOwner)),
      el("form", {onsubmit:run(async () => {
        const data = await api("/api/admin/gifts", {json:{code:giftCode.value.trim(), points:Number(points.value), plan:plan.value || null}});
        status.textContent = `${t("createGift")}: ${data.code}`;
        giftCode.value = "";
      })}, giftCode, points, plan, button(t("createGift"), null, "submit")),
      el("h4", {textContent:t("users")}),
      ...users.map((user) => line(`${user.name} · ${user.email} · ${user.plan} · ${user.points}`,
        button(t("setPoints"), () => {
          const value = window.prompt(t("setPoints"), String(user.points));
          if (value !== null) ownerAction(`/api/admin/users/${user.id}/points`, {points:Number(value)})();
        }),
        button(t("setPlan"), () => {
          const value = window.prompt(t("setPlan"), user.plan === "pro" ? "pro" : "free");
          if (value !== null) ownerAction(`/api/admin/users/${user.id}/plan`, {plan:value})();
        }))),
      el("h4", {textContent:t("topups")}),
      ...requests.map((row) => line(`#${row.id} · ${row.name} · ${row.amount} · ${row.status} · ${row.reference || ""}`,
        ...(row.status === "pending" ? [
          button(t("approve"), ownerAction(`/api/admin/topups/${row.id}/approve`, {})),
          button(t("reject"), ownerAction(`/api/admin/topups/${row.id}/reject`, {})),
        ] : []))),
      el("h4", {textContent:t("audit")}),
      ...logs.slice(0, 100).map((log) => line(`#${log.id} · ${log.action} · ${log.created_at}`)));
  }

  refresh().catch(fail);

  return el("section", {className:"settings"},
    el("h3", {textContent:t("account")}), summary,
    el("form", {onsubmit:run(async () => {
      const data = await api("/api/gifts/redeem", {json:{code:code.value.trim()}});
      status.textContent = data.message;
      code.value = "";
      await refresh();
    })}, code, button(t("redeem"), null, "submit")),
    el("form", {onsubmit:run(async () => {
      const data = await api("/api/topups", {json:{amount:Number(amount.value), reference:reference.value.trim()}});
      status.textContent = data.message;
      amount.value = reference.value = "";
      await refresh();
    })}, el("strong", {textContent:t("topup")}), amount, reference, button(t("submit"), null, "submit")),
    topups, owner, status,
    el("a", {href:"https://t.me/V6v5V", target:"_blank", rel:"noopener noreferrer", textContent:t("support")}),
    button(t("logout"), () => {
      if (!window.confirm(t("confirmLogout"))) return;
      session.set("");
      onSignedOut();
    }));
}
