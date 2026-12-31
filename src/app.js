import "./styles.css";
import {api, session} from "./api.js";
import {listen, playBlob, deviceSpeak, stopSpeaking} from "./voice.js";
import {copyText, save, share} from "./platform.js";
import {LANGUAGE_NAMES, STRINGS} from "./i18n.js";
import {accountSection} from "./account.js";
import {adminPanel} from "./admin.js";

const APP_VERSION = "3.0.0";
const defaults = {language:"auto", voice:"male", rate:1, readAloud:true, handsFree:true, saveHistory:true};
let prefs = defaults;
try { prefs = {...defaults, ...JSON.parse(localStorage.getItem("zv-prefs") || "{}")}; } catch { /* corrupted preferences */ }
let ui = localStorage.getItem("zv-language") === "en" ? "en" : "ar";

let conversationId = null;
let config = {features:{chat:true, voice:true, files:true, images:false}, plans:[]};
let me = null;               // the signed-in account, from the server
let imageMode = false;       // the next message describes a picture
let voiceAnchor = "";        // the first words of a voice chat, so "auto" keeps one language
let transcript = [];         // context for private mode, which the server does not store
let attachment = null;
let state = "idle";
let turn = 0;               // bumping it makes every pending step of the old turn a no-op
let recording = null;
let controller = null;
let voiceSession = false;   // true while a spoken conversation keeps re-opening the microphone
let lastResult = null;      // the newest assistant result, for "save that" / "share it"

const t = (key) => STRINGS[ui][key];
const $ = (selector) => document.querySelector(selector);

/** Small DOM builder; text always goes through textContent. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

const ICONS = {
  mic:'<path d="M12 15a3.5 3.5 0 0 0 3.500-3.500v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15Z"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>',
  stop:'<rect x="7" y="7" width="10" height="10" rx="2"/>',
  send:'<path d="M4 12 20 4l-6 16-2.500-6.500Z"/>',
  attach:'<path d="m20 11-8.500 8.500a5 5 0 0 1-7-7L13 4a3.300 3.300 0 0 1 4.700 4.700l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400L14.500 7"/>',
  history:'<path d="M4 12a8 8 0 1 0 2.500-5.800L4 8.500M4 4v4.500h4.500M12 8v4.500l3 2"/>',
  settings:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  image:'<rect x="3.500" y="4.500" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.600"/><path d="m5 18 5-5 3.500 3.500 2.500-2.500 4 4"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  owner:'<path d="M12 3 5 6v5c0 4.500 3 8 7 10 4-2 7-5.500 7-10V6Z"/><path d="m9 12 2 2 4-4"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

function iconButton(name, label, onclick, className = "icon-button") {
  const button = el("button", {type:"button", className, title:label, ariaLabel:label, onclick});
  button.innerHTML = icon(name);
  return button;
}

function render() {
  document.documentElement.lang = ui;
  document.documentElement.dir = ui === "ar" ? "rtl" : "ltr";
  $("#app").innerHTML = `
    <div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="shell">
      <header class="topbar">
        <div class="brand"><img src="/favicon.svg" alt="" width="42" height="42">
          <div><strong>ZYVORA <span>AI</span></strong><small dir="ltr">${t("developer")}</small></div></div>
        <div class="top-actions"></div>
      </header>
      <div class="statusline"><span class="dot" id="dot"></span><span id="connection"></span><button type="button" id="usage"></button></div>
      <button type="button" class="update hidden" id="update"></button>
      <main class="messages" id="messages" aria-live="polite">
        <div class="welcome" id="welcome">
          <div class="core" aria-hidden="true"><i></i><i></i><img src="/favicon.svg" alt=""></div>
          <h1>ZYVORA <span>AI</span></h1>
          <p>${t("hello")}</p>
          <div class="chips" id="chips"></div>
          <p class="examples" dir="ltr">${t("developer")}</p>
        </div>
      </main>
      <footer class="dock">
        <div class="stage"><div class="wave" id="wave" aria-hidden="true">${"<i></i>".repeat(21)}</div>
          <div class="state" id="state" role="status"></div></div>
        <div class="attachment hidden" id="attachment"></div>
        <div class="composer" id="composer">
          <textarea id="prompt" rows="1" maxlength="20000" aria-label="${t("placeholder")}" placeholder="${t("placeholder")}"></textarea>
          <div class="tools" id="tools"><span class="spacer"></span></div>
        </div>
        <input type="file" id="file" class="hidden" accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.txt,.md,.csv,.json,.js,.ts,.jsx,.tsx,.py,.java,.kt,.c,.cpp,.cs,.php,.sql,.html,.css,.xml,.yaml,.yml,.log">
      </footer>
    </div>
    <dialog id="sheet"></dialog>`;
  $(".top-actions").append(
    iconButton("owner", t("owner"), openOwner, "icon-button owner-only hidden"),
    iconButton("plus", t("newChat"), newChat),
    iconButton("history", t("history"), openHistory),
    iconButton("settings", t("settings"), openSettings),
  );
  $("#tools").prepend(
    iconButton("attach", t("attach"), () => $("#file").click(), "icon-button attach"),
    iconButton("image", t("imageMode"), () => setImageMode(!imageMode), "icon-button image-toggle"),
  );
  $("#tools").append(
    iconButton("mic", t("mic"), micPressed, "mic"),
    iconButton("send", t("send"), submit, "icon-button send"),
  );
  $("#chips").append(...t("suggestions").map(([label, text, image]) => el("button", {type:"button", textContent:label, onclick:() => {
    setImageMode(Boolean(image));
    $("#prompt").value = text;
    $("#prompt").focus();
  }})));
  $("#usage").onclick = openSettings;
  $("#prompt").onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
  };
  $("#prompt").oninput = (event) => {
    event.target.style.height = "auto";
    event.target.style.height = `${Math.min(event.target.scrollHeight, 140)}px`;
  };
  $("#file").onchange = (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return notice(t("tooBig"), true);
    setAttachment(file);
  };
  setState(state);
  setImageMode(imageMode);
  applyConfig();
  checkConnection();
}

function setImageMode(on) {
  imageMode = on;
  if (on) setAttachment(null);
  const button = $(".image-toggle");
  button.classList.toggle("active", on);
  button.ariaPressed = String(on);
  $("#prompt").placeholder = t(on ? "imagePlaceholder" : "placeholder");
}

/** Shows only what the server can actually do and what this account may see. */
function applyConfig() {
  const owner = me?.role === "owner";
  const allowed = (name) => owner || config.features[name];
  $(".mic").classList.toggle("hidden", !allowed("voice"));
  $(".attach").classList.toggle("hidden", !allowed("files"));
  // Picture generation needs a connected provider, for the owner too.
  $(".image-toggle").classList.toggle("hidden", !config.features.images);
  $(".owner-only").classList.toggle("hidden", !owner);
  const newer = config.latestVersion && config.latestVersion.localeCompare(APP_VERSION, undefined, {numeric:true}) > 0;
  const update = $("#update");
  update.classList.toggle("hidden", !(newer && config.downloadUrl));
  update.textContent = `${t("update")} ${config.latestVersion || ""}`;
  update.onclick = () => window.open(config.downloadUrl, "_blank", "noopener");
}

function setAttachment(file) {
  attachment = file;
  if (file && imageMode) setImageMode(false);
  const box = $("#attachment");
  box.classList.toggle("hidden", !file);
  box.replaceChildren();
  if (!file) return;
  box.append(el("span", {textContent:file.name, dir:"auto"}), iconButton("close", t("remove"), () => setAttachment(null)));
}

function setState(next, label) {
  state = next;
  document.body.dataset.state = next;
  $("#state").textContent = label || (next === "idle" ? "" : t(next));
  const mic = $(".mic");
  const active = next !== "idle";
  mic.innerHTML = icon(active ? "stop" : "mic");
  mic.title = mic.ariaLabel = t(active ? "stop" : "mic");
  $(".send").disabled = next === "thinking" || next === "transcribing";
}

async function checkConnection() {
  let key = "online";
  try {
    const health = await api("/api/health", {timeout:8000});
    if (!health.geminiConfigured && !health.openAiConfigured) key = "noKey";
    config = await api("/api/config", {timeout:8000});
  } catch {
    key = navigator.onLine ? "serverDown" : "offline";
  }
  if (!$("#dot")) return;
  $("#dot").dataset.status = key === "online" ? "ok" : "bad";
  $("#connection").textContent = t(key);
  refreshUsage();
}

async function refreshUsage() {
  if (!session.token) me = null;
  else {
    try {
      me = await api("/api/me", {timeout:8000});
      const usage = await api("/api/usage", {timeout:8000});
      $("#usage").textContent = usage.limit === null ? `· ${usage.planName}`
        : `· ${usage.planName} · ${usage.remainingToday}/${usage.limit} ${t("left")} · ${usage.points} ${t("points")}`;
    } catch (error) {
      if (error.status === 401 || error.status === 403) { session.set(""); me = null; }
    }
  }
  if (!me) $("#usage").textContent = "";
  applyConfig();
}

export function explain(error) {
  const e = t("errors");
  const message = error.message || "";
  if (e[error.code]) return e[error.code];
  if (/no quota/i.test(message)) return e.quota;
  if (/daily limit|not enough credits/i.test(message)) return e.daily;
  if (/switched off/i.test(message)) return e.switchedOff;
  if (/disabled/i.test(message)) return e.disabled;
  if (/registration is closed/i.test(message)) return e.closed;
  if (/per day/i.test(message)) return e.providerDaily;
  if (/high demand|rate limit|too many|quota/i.test(message)) return e.busy;
  if (/timed out/i.test(message)) return e.timeout;
  if (/incorrect email/i.test(message)) return e.credentials;
  if (/session expired|account no longer/i.test(message)) return e.expired;
  if (/already exists/i.test(message)) return e.exists;
  if (/file type/i.test(message)) return e.fileType;
  return message;
}

// ---------- messages ----------

function scrollDown() {
  const box = $("#messages");
  box.scrollTop = box.scrollHeight;
}

function richText(text) {
  const parts = text.split(/```[\w+-]*\n?/);
  return parts.map((part, index) => {
    if (index % 2 === 0) return part.trim() && el("div", {className:"text", dir:"auto", textContent:part.trim()});
    const code = part.replace(/\n$/, "");
    return el("div", {className:"code"},
      el("button", {type:"button", textContent:t("copy"), onclick:() => act(() => copyText(code), "copied")}),
      el("pre", {dir:"ltr", textContent:code}));
  }).filter(Boolean);
}

async function act(operation, done) {
  try {
    const outcome = await operation();
    toast(t(outcome || done));
  } catch (error) {
    if (error.name !== "AbortError") toast(t("actionFailed"), true);
  }
}

function toast(message, bad) {
  document.querySelector(".toast")?.remove();
  const node = el("div", {className:`toast${bad ? " bad" : ""}`, textContent:message, role:"status"});
  document.body.append(node);
  setTimeout(() => node.remove(), 2500);
}

function itemsFor(result) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  if (result.file) return {name:result.file.name, text:result.file.content};
  if (result.imageUrl) return {name:`zyvora-${stamp}.${/^data:image\/jpe?g/.test(result.imageUrl) ? "jpg" : "png"}`, url:result.imageUrl};
  return {name:`zyvora-${stamp}.txt`, text:result.text};
}

const actionButton = (label, onclick) => el("button", {type:"button", textContent:t(label), onclick});

function addMessage(role, result) {
  $("#welcome")?.classList.add("hidden");
  const bubble = el("div", {className:"bubble"}, ...richText(result.text || ""));
  if (result.imageUrl) bubble.append(el("img", {src:result.imageUrl, alt:result.imagePrompt || "", onload:scrollDown}));
  if (result.file) bubble.append(el("div", {className:"file-card"},
    el("strong", {textContent:result.file.name, dir:"auto"}), el("pre", {dir:"auto", textContent:result.file.content.slice(0, 600)})));
  if (role === "assistant" && !result.error) {
    const item = () => itemsFor(result);
    bubble.append(el("div", {className:"actions"},
      actionButton("copy", () => act(() => copyText(result.file?.content || result.text), "copied")),
      actionButton("share", () => act(() => share(item()), "shared")),
      actionButton("save", () => act(() => save(item()), "saved")),
      actionButton("play", () => { endVoice(); speakReply(result.text, turn); })));
  }
  $("#messages").append(el("article", {className:`message ${role}${result.error ? " error" : ""}`}, bubble));
  scrollDown();
}

function notice(text, error = false) {
  addMessage("assistant", {text, error});
}

// ---------- the turn: request, show, act, speak, listen again ----------

function endVoice() {
  turn++;
  voiceSession = false;
  recording?.cancel();
  recording = null;
  controller?.abort();
  controller = null;
  stopSpeaking();
  setState("idle");
}

function micPressed() {
  if (state === "listening") {
    voiceSession = false;
    recording?.stop();   // send what was said so far, then don't reopen
    return;
  }
  if (state !== "idle") return endVoice();
  if (!session.token) return openSettings();
  voiceSession = true;
  startListening();
}

async function startListening() {
  const mine = ++turn;
  stopSpeaking();
  setState("listening");
  let current;
  try {
    current = await listen((level) => $("#wave").style.setProperty("--level", level));
    if (mine !== turn) return current.cancel();
    recording = current;
    const audio = await current.done;
    recording = null;
    if (mine !== turn) return;
    if (!audio) {
      if (voiceSession) notice(t("noSpeech"));
      return endVoice();
    }
    setState("transcribing");
    controller = new AbortController();
    const form = new FormData();
    form.append("language", prefs.language);
    form.append("file", audio, "speech.wav");
    const {text} = await api("/api/voice/transcribe", {form, signal:controller.signal, timeout:100_000});
    if (mine !== turn) return;
    if (!text) { notice(t("noSpeech")); return endVoice(); }
    if (/^(توقف|اسكت|كافي|وقف|stop|be quiet)[\s.!؟،]*$/i.test(text.trim())) {
      addMessage("user", {text});
      return endVoice();
    }
    voiceAnchor ||= text;
    await runTurn(text, true);
  } catch (error) {
    current?.cancel();
    if (mine !== turn || error.code === "cancel") return;
    endVoice();
    const microphone = {NotAllowedError:"micDenied", SecurityError:"micDenied", NotFoundError:"micMissing", NotReadableError:"micMissing", NotSupportedError:"micUnsupported"}[error.name];
    notice(microphone ? t(microphone) : `${t("failed")}: ${explain(error)}`, true);
  }
}

function submit() {
  const input = $("#prompt");
  const text = input.value.trim();
  if ((!text && !attachment) || state === "thinking" || state === "transcribing") return;
  if (!session.token) return openSettings();
  if (imageMode && !text) return input.focus();
  endVoice();
  input.value = "";
  input.style.height = "auto";
  runTurn(text, false);
}

async function runTurn(text, spoken) {
  const mine = ++turn;
  const file = attachment;
  if (file) setAttachment(null);
  const drawing = imageMode && !spoken && !file;
  if (imageMode) setImageMode(false);
  const prompt = text || t("analyze");
  addMessage("user", {text:file ? `${prompt}\n📎 ${file.name}` : prompt});
  setState("thinking");
  controller = new AbortController();
  try {
    let result;
    const context = {language:prefs.language, conversationId:conversationId || ""};
    if (spoken) context.voiceAnchor = voiceAnchor;
    if (!prefs.saveHistory) Object.assign(context, {private:true, context:transcript.slice(-10)});
    if (file) {
      const form = new FormData();
      Object.entries({...context, prompt}).forEach(([key, value]) => form.append(key, Array.isArray(value) ? JSON.stringify(value) : value));
      form.append("file", file);
      result = await api("/api/analyze", {form, signal:controller.signal});
    } else if (drawing) {
      const picture = await api("/api/image", {json:{...context, prompt}, signal:controller.signal});
      result = {...picture, text:t("yourPicture"), imagePrompt:prompt};
    } else {
      result = await api("/api/chat", {json:{...context, prompt}, signal:controller.signal});
    }
    if (mine !== turn) return;
    conversationId = result.conversationId || conversationId;
    transcript.push({role:"user", content:prompt}, {role:"assistant", content:result.text});
    transcript = transcript.slice(-10);
    const previous = lastResult;
    addMessage("assistant", result);
    refreshUsage();
    if (!result.command) lastResult = result;
    if (result.preferences) applyPreferences(result.preferences);
    if (result.command && !await runCommand(result.command, previous)) return;
    if (spoken || prefs.readAloud) await speakReply(result.text, mine);
    if (mine !== turn) return;
    if (spoken && voiceSession && prefs.handsFree) return startListening();
    voiceSession = false;
    setState("idle");
  } catch (error) {
    if (mine !== turn || error.code === "cancel") return;
    voiceSession = false;
    setState("idle");
    if (file) setAttachment(file);
    if (drawing) { setImageMode(true); $("#prompt").value = text; }
    notice(`${t("failed")}: ${explain(error)}`, true);
    if (error.status === 401) { session.set(""); openSettings(); }
    checkConnection();
  }
}

const speakable = (text) => text
  .replace(/```[\s\S]*?```/g, " ")
  .replace(/https?:\/\/\S+/g, " ")
  .replace(/[*_#`>|]/g, "")
  .trim()
  .slice(0, 1500);

async function speakReply(reply, mine) {
  const text = speakable(reply || "");
  if (!text) return;
  setState("speaking", t("preparingVoice"));
  controller = new AbortController();
  try {
    const audio = await api("/api/voice/speak", {json:{text, voice:prefs.voice, language:prefs.language}, blob:true, signal:controller.signal, timeout:100_000});
    if (mine !== turn) return;
    setState("speaking");
    await playBlob(audio, prefs.rate);
  } catch (error) {
    if (mine !== turn || error.code === "cancel") return;
    const lang = /[\u0600-\u06FF]/.test(text) ? "ar" : "en";
    setState("speaking");
    await deviceSpeak(text, lang, prefs.rate).catch(() => toast(`${t("noVoice")}: ${explain(error)}`, true));
  }
  if (mine === turn && !voiceSession) setState("idle");
}

function savePrefs(change) {
  prefs = {...prefs, ...change};
  localStorage.setItem("zv-prefs", JSON.stringify(prefs));
}

function applyPreferences({language, voice, speed}) {
  const change = {};
  if (LANGUAGE_NAMES.some(([id]) => id === language)) change.language = language;
  if (voice === "male" || voice === "female") change.voice = voice;
  if (speed) change.rate = speed === "normal" ? 1 : Math.min(1.5, Math.max(0.7, prefs.rate + (speed === "faster" ? 0.15 : -0.15)));
  savePrefs(change);
}

/** Returns false when the command ends the turn. */
async function runCommand(command, previous) {
  if (command === "stop_listening") { endVoice(); return false; }
  if (command === "new_chat") { newChat(); return false; }
  if (command === "open_history") { endVoice(); openHistory(); return false; }
  if (command === "open_settings") { endVoice(); openSettings(); return false; }
  if (command === "delete_conversation") { endVoice(); if (conversationId) await deleteConversation(conversationId); return false; }
  const operation = {save_last:[save, "saved"], share_last:[share, "shared"], copy_last:[(item) => copyText(item.text || item.url), "copied"]}[command];
  if (operation) {
    if (!previous) toast(t("nothingYet"), true);
    else await act(() => operation[0](itemsFor(previous)), operation[1]);
  }
  return true;
}

// ---------- the sheet: history and settings stay on the same screen ----------

function openSheet(title, ...content) {
  const sheet = $("#sheet");
  sheet.replaceChildren(
    el("div", {className:"sheet-head"}, el("h2", {textContent:title}), iconButton("close", t("close"), () => sheet.close())),
    ...content);
  if (!sheet.open) sheet.showModal();
}

function newChat() {
  endVoice();
  conversationId = null;
  lastResult = null;
  voiceAnchor = "";
  transcript = [];
  setAttachment(null);
  setImageMode(false);
  [...document.querySelectorAll(".message")].forEach((node) => node.remove());
  $("#welcome").classList.remove("hidden");
}

async function deleteConversation(id) {
  if (!window.confirm(t("confirmDelete"))) return false;
  try {
    await api(`/api/conversations/${id}`, {method:"DELETE"});
    if (id === conversationId) newChat();
    return true;
  } catch (error) {
    toast(explain(error), true);
    return false;
  }
}

async function loadConversation(id) {
  try {
    const messages = await api(`/api/conversations/${id}`);
    newChat();
    conversationId = id;
    for (const message of messages) {
      const image = message.content.match(/!\[([^\]]*)\]\(((?:data:image\/|https:)[^)]+)\)/);
      const result = image
        ? {text:message.content.replace(image[0], "").trim(), imageUrl:image[2], imagePrompt:image[1]}
        : {text:message.role === "user" ? message.content.replace(/\n<file>[\s\S]*<\/file>\n\nUser request:/, "\n") : message.content};
      addMessage(message.role === "user" ? "user" : "assistant", result);
      if (message.role === "assistant") lastResult = result;
    }
    transcript = messages.slice(-10).map(({role, content}) => ({role, content:content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").slice(0, 4000)}));
    $("#sheet").close();
  } catch (error) {
    toast(explain(error), true);
  }
}

async function openHistory() {
  if (!session.token) return openSettings();
  const list = el("div", {className:"list"}, el("p", {textContent:"…"}));
  openSheet(t("history"),
    el("button", {type:"button", className:"primary wide", textContent:t("newChat"), onclick:() => { newChat(); $("#sheet").close(); }}),
    list);
  try {
    const rows = await api("/api/conversations");
    list.replaceChildren(...rows.map((row) => {
      const item = el("div", {className:"row"},
        el("button", {type:"button", className:"title", dir:"auto", textContent:row.title, onclick:() => loadConversation(row.id)}),
        el("button", {type:"button", textContent:t("remove_chat"), onclick:async () => { if (await deleteConversation(row.id)) item.remove(); }}));
      return item;
    }));
    if (!rows.length) list.append(el("p", {textContent:t("noHistory")}));
    else list.append(el("button", {type:"button", textContent:t("clearHistory"), onclick:async () => {
      if (!window.confirm(t("confirmClear"))) return;
      try { await api("/api/conversations", {method:"DELETE"}); newChat(); openHistory(); } catch (error) { toast(explain(error), true); }
    }}));
  } catch (error) {
    list.replaceChildren(el("p", {textContent:explain(error)}));
  }
}

function field(label, control) {
  return el("label", {}, el("span", {textContent:label}), control);
}

function select(options, value, onchange) {
  const node = el("select", {onchange:(event) => onchange(event.target.value)},
    ...options.map(([id, name]) => el("option", {value:id, textContent:name})));
  node.value = value;
  return node;
}

function toggle(label, key) {
  return el("label", {className:"toggle"}, el("span", {textContent:label}),
    el("input", {type:"checkbox", checked:prefs[key], onchange:(event) => savePrefs({[key]:event.target.checked})}));
}

function openSettings() {
  const speed = el("input", {type:"range", min:"0.7", max:"1.5", step:"0.05", value:String(prefs.rate), oninput:(event) => savePrefs({rate:Number(event.target.value)})});
  const voiceControls = el("section", {className:"settings"},
    field(t("language"), select(LANGUAGE_NAMES, prefs.language, (language) => savePrefs({language}))),
    field(t("voice"), select([["male", t("male")], ["female", t("female")]], prefs.voice, (voice) => savePrefs({voice}))),
    field(t("speed"), speed),
    toggle(t("readAloud"), "readAloud"),
    toggle(t("handsFree"), "handsFree"),
    toggle(t("saveHistory"), "saveHistory"),
    field(t("ui"), select([["ar", "العربية"], ["en", "English"]], ui, (value) => {
      ui = value;
      localStorage.setItem("zv-language", ui);
      endVoice();
      const kept = [...document.querySelectorAll(".message")];
      render();
      if (kept.length) { $("#welcome").classList.add("hidden"); $("#messages").append(...kept); }
      openSettings();
    })));
  const account = accountSection({
    t, explain,
    onSignedIn:() => { openSettings(); checkConnection(); },
    onSignedOut:() => { newChat(); openSettings(); checkConnection(); },
  });
  const about = el("p", {className:"about"}, `${t("about")}\n${t("developer")}`);
  openSheet(t("settings"), ...(session.token ? [voiceControls, account] : [account, voiceControls]), about);
}

function openOwner() {
  if (me?.role !== "owner") return;
  endVoice();
  openSheet(t("owner"), adminPanel({t, explain}));
}

// Releasing the microphone when the app goes to the background keeps sessions from piling up.
document.addEventListener("visibilitychange", () => { if (document.hidden && state !== "idle" && state !== "thinking") endVoice(); });
window.addEventListener("online", checkConnection);
window.addEventListener("offline", checkConnection);
setInterval(() => { if (!document.hidden) checkConnection(); }, 60_000);

render();
setTimeout(() => { const splash = $("#splash"); splash?.classList.add("gone"); setTimeout(() => splash?.remove(), 500); }, 1400);
