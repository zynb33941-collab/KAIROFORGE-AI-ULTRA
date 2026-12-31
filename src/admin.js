// The owner panel. It is only built for the owner, and every request is checked again on the server.
import {api} from "./api.js";
import {el} from "./app.js";

export function adminPanel({t, explain}) {
  const status = el("p", {className:"status", role:"status"});
  const body = el("div", {className:"list"});
  const run = (operation, reload = true) => async (event) => {
    event?.preventDefault();
    status.textContent = "";
    try {
      await operation();
      status.textContent = t("done");
      if (reload) await load();
    } catch (error) {
      status.textContent = explain(error);
    }
  };
  const input = (label, value = "", props = {}) => el("input", {ariaLabel:label, placeholder:label, value:String(value), ...props});
  const labelled = (label, control) => el("label", {}, el("span", {textContent:label}), control);
  const number = (label, value) => input(label, value, {type:"number", min:"0"});
  const button = (label, onclick, type = "button") => el("button", {type, textContent:label, onclick});
  const line = (text, ...buttons) => el("div", {className:"row"}, el("span", {textContent:text, dir:"auto"}), ...buttons);
  const block = (title, ...children) => el("details", {className:"block"}, el("summary", {textContent:title}), el("div", {className:"list"}, ...children));
  const check = (label, checked) => {
    const box = el("input", {type:"checkbox", checked});
    return {box, node:el("label", {className:"toggle"}, el("span", {textContent:label}), box)};
  };

  function planForm(plan) {
    const id = input("id", plan?.id || "", {readOnly:Boolean(plan), required:true, dir:"ltr"});
    const name = input(t("name"), plan?.name || "");
    const fields = {
      daily_limit:number(t("dailyLimit"), plan?.daily_limit ?? 50),
      daily_images:number(t("dailyImages"), plan?.daily_images ?? 5),
      credits:number(t("planCredits"), plan?.credits ?? 0),
      days:number(t("planDays"), plan?.days ?? 30),
    };
    const price = input(t("price"), plan?.price || "");
    const active = check(t("planActive"), plan ? Boolean(plan.active) : true);
    return el("form", {className:"card", onsubmit:run(() => api("/api/admin/plans", {json:{
      id:id.value, name:name.value, price:price.value, active:active.box.checked,
      ...Object.fromEntries(Object.entries(fields).map(([key, node]) => [key, Number(node.value)])),
    }}))},
      el("strong", {textContent:plan ? plan.name : t("newPlan")}),
      labelled("id", id), labelled(t("name"), name),
      labelled(t("dailyLimit"), fields.daily_limit), labelled(t("dailyImages"), fields.daily_images),
      labelled(t("planCredits"), fields.credits), labelled(t("planDays"), fields.days),
      labelled(t("price"), price), active.node, button(t("saveChanges"), null, "submit"));
  }

  async function load() {
    const [overview, users, requests, logs] = await Promise.all(
      ["overview", "users", "topups", "audit"].map((name) => api(`/api/admin/${name}`)));
    const {stats, settings, plans, services} = overview;
    const open = [...body.querySelectorAll("details")].map((node) => node.open);

    const features = Object.entries(settings.features).map(([name, on]) => ({name, ...check(t(`feature_${name}`), on)}));
    const textCost = number(t("textCost"), settings.textCost);
    const imageCost = number(t("imageCost"), settings.imageCost);
    const latestVersion = input(t("latestVersion"), settings.latestVersion, {dir:"ltr"});
    const downloadUrl = input(t("downloadUrl"), settings.downloadUrl, {dir:"ltr"});
    const supportUrl = input(t("support"), settings.supportUrl, {dir:"ltr"});

    const giftCode = input(t("giftCode"), "", {maxLength:64, required:true});
    const giftPoints = number(t("points"), 0);
    const giftPlan = el("select", {ariaLabel:t("plan")}, el("option", {value:"", textContent:"—"}),
      ...plans.map((plan) => el("option", {value:plan.id, textContent:plan.name})));

    const usage = (rows) => rows.map((row) => `${row.kind}: ${row.n}${row.credits ? ` (${row.credits} ${t("points")})` : ""}`).join(" · ") || "0";

    const userCard = (user) => {
      const points = number(t("points"), user.points);
      const plan = el("select", {ariaLabel:t("plan")}, ...plans.map((p) => el("option", {value:p.id, textContent:p.name})));
      plan.value = user.plan;
      const card = el("div", {className:"card"},
        el("strong", {textContent:`${user.name} · ${user.email}`, dir:"auto"}),
        el("small", {textContent:`${user.plan} · ${user.points} ${t("points")}${user.disabled ? ` · ${t("disabled")}` : ""}`}));
      if (user.role !== "owner") {
        card.append(
          el("div", {className:"pair"}, points, button(t("setPoints"), run(() => api(`/api/admin/users/${user.id}/points`, {json:{points:Number(points.value)}})))),
          el("div", {className:"pair"}, plan, button(t("setPlan"), run(() => api(`/api/admin/users/${user.id}/plan`, {json:{plan:plan.value}})))),
          button(t(user.disabled ? "enable" : "disable"), run(() => api(`/api/admin/users/${user.id}/disabled`, {json:{disabled:!user.disabled}}))));
      }
      return card;
    };

    body.replaceChildren(
      block(t("monitoring"),
        line(`${t("users")}: ${stats.users} · ${t("activeToday")}: ${stats.activeToday}`),
        line(`${t("today")}: ${usage(stats.today)}`),
        line(`${t("last30")}: ${usage(stats.last30)}`),
        line(`Gemini: ${services.gemini ? "✓" : "✗"} · OpenAI: ${services.openai ? "✓" : "✗"}`),
        ...(services.volume ? [] : [el("p", {className:"status", textContent:t("noVolume")})])),
      block(t("appSettings"), el("form", {className:"list", onsubmit:run(() => api("/api/admin/settings", {json:{
        features:Object.fromEntries(features.map((f) => [f.name, f.box.checked])),
        textCost:Number(textCost.value), imageCost:Number(imageCost.value),
        latestVersion:latestVersion.value, downloadUrl:downloadUrl.value, supportUrl:supportUrl.value,
      }}))},
        ...features.map((f) => f.node),
        labelled(t("textCost"), textCost), labelled(t("imageCost"), imageCost),
        labelled(t("latestVersion"), latestVersion), labelled(t("downloadUrl"), downloadUrl), labelled(t("support"), supportUrl),
        button(t("saveChanges"), null, "submit"))),
      block(t("plans"), ...plans.map(planForm), planForm()),
      block(`${t("users")} (${users.length})`, ...users.map(userCard)),
      block(t("topups"), ...requests.map((row) => line(`#${row.id} · ${row.name} · ${row.amount} · ${row.status} · ${row.reference || ""}`,
        ...(row.status === "pending" ? [
          button(t("approve"), run(() => api(`/api/admin/topups/${row.id}/approve`, {json:{}}))),
          button(t("reject"), run(() => api(`/api/admin/topups/${row.id}/reject`, {json:{}}))),
        ] : [])))),
      block(t("createGift"), el("form", {className:"list", onsubmit:run(() => api("/api/admin/gifts", {json:{
        code:giftCode.value.trim(), points:Number(giftPoints.value), plan:giftPlan.value || null,
      }}))}, giftCode, labelled(t("points"), giftPoints), labelled(t("plan"), giftPlan), button(t("createGift"), null, "submit"))),
      block(t("audit"), ...logs.slice(0, 100).map((log) => line(`#${log.id} · ${log.action} · ${log.created_at}`))));
    body.querySelectorAll("details").forEach((node, index) => { node.open = open.length ? open[index] : index === 0; });
  }

  load().catch((error) => { status.textContent = explain(error); });
  return el("section", {className:"settings"}, status, body);
}
