import "./styles.css";

const savedLanguage = localStorage.getItem("kf-language") || "en";
let language = savedLanguage;
let token = localStorage.getItem("kf-token") || "";
let account = null;
let currentConversation = null;
let attachment = null;
let voicePeer = null;
let voiceStream = null;
let mode = "chat";
const apiBase = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

const copy = {
  en: {
    newChat:"New chat", assistant:"Assistant", chat:"AI Chat", voice:"Real-time Voice",
    image:"Image Studio", video:"Video Studio", analyze:"Analyze", writing:"Writing",
    coding:"Coding", translate:"Translate", math:"Math & School", login:"Sign in",
    account:"Account", welcome:"What can I help you build?", subtitle:"Chat, create, analyze, translate, and learn.",
    placeholder:"Ask anything...",
    signOut:"Sign out", giftCode:"Gift code", redeem:"Redeem", topup:"Ki Card top-up",
    amount:"Points amount", reference:"Payment reference", submit:"Submit request",
    pendingTopups:"Your top-up requests", ownerDashboard:"Owner dashboard",
    refresh:"Refresh", createGift:"Create gift", points:"Points", plan:"Plan",
    support:"Support on Telegram", free:"Free", pro:"Pro",
    general:"General intelligence", liveMic:"Live microphone", generateImages:"Generate images",
    generateVideos:"Generate videos", analyzeFiles:"Image / PDF / files",
    draftImprove:"Draft & improve", codeDebug:"Code & debug", languagePair:"Arabic & English",
    signInRequired:"Sign in to start", accountLoadFailed:"Could not load account data.",
    logoutConfirm:"Sign out of this account?",
    videoPending:"Video generation is processing",
    videoReady:"Your video is ready.",
    apiUnavailable:"Could not reach the server. Check your API URL and connection.",
  },
  ar: {
    newChat:"محادثة جديدة", assistant:"المساعد", chat:"محادثة الذكاء", voice:"المحادثة الصوتية",
    image:"استوديو الصور", video:"استوديو الفيديو", analyze:"تحليل", writing:"كتابة",
    coding:"برمجة", translate:"ترجمة", math:"رياضيات ومدرسة", login:"تسجيل الدخول",
    account:"الحساب", welcome:"ماذا يمكنني مساعدتك في بناءه؟", subtitle:"تحدث وأنشئ وحلل وترجم وتعلم.",
    placeholder:"اسألني أي شيء...",
    signOut:"تسجيل الخروج", giftCode:"رمز الهدية", redeem:"استرداد", topup:"شحن بطاقة Ki",
    amount:"عدد النقاط", reference:"مرجع الدفع", submit:"إرسال الطلب",
    pendingTopups:"طلبات الشحن", ownerDashboard:"لوحة المالك",
    refresh:"تحديث", createGift:"إنشاء هدية", points:"النقاط", plan:"الخطة",
    support:"الدعم عبر تيليجرام", free:"مجانية", pro:"احترافية",
    general:"مساعد ذكي", liveMic:"ميكروفون مباشر", generateImages:"إنشاء صور",
    generateVideos:"إنشاء فيديو", analyzeFiles:"صور / PDF / ملفات",
    draftImprove:"صياغة وتحسين", codeDebug:"برمجة وتصحيح", languagePair:"العربية والإنجليزية",
    signInRequired:"سجّل الدخول للبدء", accountLoadFailed:"تعذر تحميل بيانات الحساب.",
    logoutConfirm:"هل تريد تسجيل الخروج؟",
    videoPending:"جارٍ تجهيز الفيديو",
    videoReady:"الفيديو جاهز.",
    apiUnavailable:"تعذر الاتصال بالخادم. تحقق من رابط API والاتصال.",
  }
};

function api(path, options = {}) {
  return fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : {"Content-Type":"application/json"}),
      ...(token ? {Authorization:`Bearer ${token}`} : {}),
      ...options.headers,
    },
  });
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    throw new Error(copy[language].apiUnavailable);
  }
}

function render() {
  const t = copy[language];
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  document.querySelector("#app").innerHTML = `
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="brand"><div class="logo">A</div><div>KAIROFORGE <span>ULTRA</span></div></div>
        <button class="new-chat" id="new-chat">＋ ${t.newChat}</button>
        <div class="conversations" id="conversations"></div>
        <div class="side-actions">
          <button id="account-button">◉ ${t.account}</button>
          <a class="support-link" href="https://t.me/V6v5V" target="_blank" rel="noopener noreferrer">↗ ${t.support}</a>
        </div>
        <div class="usage" id="usage"></div>
      </aside>
      <main class="main">
        <header class="topbar">
          <button class="icon-button" id="menu-button">☰</button>
          <div>${t.assistant}</div>
          <div class="topbar-actions">
            <button class="lang-button" id="lang-button">${language === "en" ? "العربية" : "English"}</button>
            <button class="icon-button" id="login-button">${token ? t.account : t.login}</button>
          </div>
        </header>
        <div class="content">
          <section class="chat">
            <div class="messages" id="messages"></div>
            <div class="welcome" id="welcome">
              <h1>${t.welcome.replace(" ", " ")}</h1>
              <p>${t.subtitle}</p>
              <div class="feature-grid">
                ${feature("chat","💬",t.chat,t.general)}
                ${feature("voice","◉",t.voice,t.liveMic)}
                ${feature("image","▧",t.image,t.generateImages)}
                ${feature("video","▶",t.video,t.generateVideos)}
                ${feature("analyze","⌕",t.analyze,t.analyzeFiles)}
                ${feature("writing","✎",t.writing,t.draftImprove)}
                ${feature("coding","‹›",t.coding,t.codeDebug)}
                ${feature("translate","文",t.translate,t.languagePair)}
              </div>
            </div>
            <div class="composer-wrap">
              <div class="attachment-name" id="attachment-name"></div>
              <div class="composer">
                <button class="tool-button" id="attach-button" title="Attach file">＋</button>
                <textarea id="prompt" rows="1" placeholder="${t.placeholder}"></textarea>
                <button class="tool-button" id="voice-button" title="${t.voice}">◉</button>
                <button class="send-button" id="send-button">➤</button>
              </div>
              <input type="file" id="file-input" class="hidden" accept="image/*,.pdf,.txt,.md,.csv,.json,.js,.ts,.html,.css,.xml,.yaml,.yml" />
            </div>
          </section>
        </div>
      </main>
    </div>
    <div class="modal-backdrop hidden" id="auth-modal">
      <div class="modal">
        <h2 id="auth-title">${t.login}</h2>
        <div id="auth-fields">
          <input id="auth-name" placeholder="${language === "ar" ? "الاسم" : "Name"}" />
          <input id="auth-email" type="email" placeholder="Email" />
          <input id="auth-password" type="password" placeholder="${language === "ar" ? "كلمة المرور" : "Password"}" />
          <div class="status" id="auth-status"></div>
          <div class="modal-actions">
            <button id="auth-login">${t.login}</button>
            <button class="primary" id="auth-register">${language === "ar" ? "إنشاء حساب" : "Create account"}</button>
            <button id="auth-close">×</button>
          </div>
        </div>
        <section id="account-panel" class="hidden">
          <p id="account-summary"></p>
          <form id="gift-form" class="account-form">
            <label>${t.giftCode}<input id="gift-code" maxlength="64" required /></label>
            <button class="primary">${t.redeem}</button>
          </form>
          <form id="topup-form" class="account-form">
            <strong>${t.topup}</strong>
            <label>${t.amount}<input id="topup-amount" type="number" min="1" max="1000000000" step="1" required /></label>
            <label>${t.reference}<input id="topup-reference" maxlength="200" /></label>
            <button class="primary">${t.submit}</button>
          </form>
          <div id="user-topups"></div>
          <section id="owner-panel" class="hidden">
            <h3>${t.ownerDashboard}</h3>
            <button id="owner-refresh">${t.refresh}</button>
            <form id="owner-gift-form" class="account-form">
              <strong>${t.createGift}</strong>
              <label>${t.giftCode}<input id="owner-gift-code" maxlength="64" required /></label>
              <label>${t.points}<input id="owner-gift-points" type="number" min="0" max="1000000000" step="1" value="0" /></label>
              <label>${t.plan}<select id="owner-gift-plan"><option value="">—</option><option value="pro">${t.pro}</option></select></label>
              <button class="primary">${t.createGift}</button>
            </form>
            <h4>${language === "ar" ? "المستخدمون" : "Users"}</h4>
            <div class="admin-list" id="owner-users"></div>
            <h4>${language === "ar" ? "طلبات الشحن" : "Top-up requests"}</h4>
            <div class="admin-list" id="owner-topups"></div>
            <h4>${language === "ar" ? "سجل التدقيق" : "Audit log"}</h4>
            <div class="admin-list" id="owner-audit"></div>
          </section>
          <div class="status" id="account-status" role="status"></div>
          <div class="modal-actions">
            <button id="logout-button">${t.signOut}</button>
            <button id="account-close">×</button>
          </div>
        </div>
      </div>
    </div>
  `;
  bindEvents();
  refreshConversations();
  refreshUsage();
  refreshAccount();
}

function feature(id, icon, title, subtitle) {
  return `<button class="feature" data-feature="${id}"><div>${icon}</div><strong>${title}</strong><small>${subtitle}</small></button>`;
}

function bindEvents() {
  document.querySelector("#lang-button").onclick = () => {
    language = language === "en" ? "ar" : "en";
    localStorage.setItem("kf-language", language);
    render();
  };
  document.querySelector("#menu-button").onclick = () => document.querySelector("#sidebar").classList.toggle("open");
  document.querySelector("#new-chat").onclick = () => {
    currentConversation = null;
    document.querySelector("#messages").innerHTML = "";
    document.querySelector("#welcome").classList.remove("hidden");
  };
  document.querySelectorAll("[data-feature]").forEach((button) => button.onclick = () => selectFeature(button.dataset.feature));
  document.querySelector("#send-button").onclick = sendMessage;
  document.querySelector("#prompt").onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); }
  };
  document.querySelector("#attach-button").onclick = () => document.querySelector("#file-input").click();
  document.querySelector("#file-input").onchange = (event) => {
    attachment = event.target.files[0] || null;
    document.querySelector("#attachment-name").textContent = attachment ? `📎 ${attachment.name}` : "";
  };
  document.querySelector("#voice-button").onclick = toggleVoice;
  document.querySelector("#login-button").onclick = openAuth;
  document.querySelector("#account-button").onclick = openAuth;
  document.querySelector("#auth-close").onclick = () => document.querySelector("#auth-modal").classList.add("hidden");
  document.querySelector("#auth-login").onclick = () => authenticate("login");
  document.querySelector("#auth-register").onclick = () => authenticate("register");
  document.querySelector("#account-close").onclick = () => document.querySelector("#auth-modal").classList.add("hidden");
  document.querySelector("#logout-button").onclick = logout;
  document.querySelector("#gift-form").onsubmit = redeemGift;
  document.querySelector("#topup-form").onsubmit = submitTopup;
  document.querySelector("#owner-refresh").onclick = refreshOwnerDashboard;
  document.querySelector("#owner-gift-form").onsubmit = createGift;
}

function selectFeature(feature) {
  mode = feature;
  document.querySelector("#welcome").classList.add("hidden");
  const prompts = {
    voice: "Starting a real-time voice session...",
    image: "Describe the image you want to generate.",
    video: "Describe the video you want to generate.",
    analyze: "Attach an image or PDF, then describe what you want analyzed.",
    writing: "Paste or describe what you want to write.",
    coding: "Describe the code task or paste code to review.",
    translate: "Enter the text to translate.",
  };
  if (feature === "voice") toggleVoice();
  else if (prompts[feature]) addMessage("assistant", prompts[feature]);
}

function addMessage(role, content, html = false) {
  document.querySelector("#welcome").classList.add("hidden");
  const messages = document.querySelector("#messages");
  const element = document.createElement("div");
  element.className = `message ${role}`;
  element.innerHTML = `<div class="bubble">${html ? content : escapeHtml(content)}</div>`;
  messages.appendChild(element);
  messages.scrollTop = messages.scrollHeight;
  return element.querySelector(".bubble");
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

async function sendMessage() {
  const input = document.querySelector("#prompt");
  const prompt = input.value.trim();
  if (!prompt && !attachment) return;
  if (!token) { openAuth(); return; }
  addMessage("user", prompt || `Analyze ${attachment.name}`);
  input.value = "";

  try {
    let response;
    if (attachment) {
      const form = new FormData();
      form.append("file", attachment);
      form.append("prompt", prompt || "Analyze this file in detail.");
      form.append("conversationId", currentConversation || "");
      response = await api("/api/analyze", {method:"POST", body:form});
      attachment = null;
      document.querySelector("#attachment-name").textContent = "";
    } else if (mode === "image") {
      response = await api("/api/image", {method:"POST", body:JSON.stringify({prompt})});
    } else if (mode === "video") {
      response = await api("/api/video", {method:"POST", body:JSON.stringify({prompt})});
    } else {
      response = await api("/api/chat", {method:"POST", body:JSON.stringify({
        prompt, mode, conversationId:currentConversation
      })});
    }
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Request failed");
    currentConversation = data.conversationId || currentConversation;
    if (data.imageUrl) addMessage("assistant", `Generated image:<br><img src="${escapeHtml(data.imageUrl)}" alt="Generated image">`, true);
    else if (data.videoUrl) addMessage("assistant", `Generated video:<br><video controls src="${escapeHtml(data.videoUrl)}"></video>`, true);
    else addMessage("assistant", data.text || data.message);
    if (data.jobId) monitorVideo(data.jobId);
    refreshConversations();
    refreshUsage();
  } catch (error) {
    addMessage("assistant", `Error: ${error.message}`);
  }
}

async function monitorVideo(jobId) {
  const statusMessage = addMessage("assistant",copy[language].videoPending);
  for (let attempt=0; attempt<60; attempt++) {
    await new Promise((resolve) => setTimeout(resolve,10_000));
    try {
      const response = await api(`/api/video/${encodeURIComponent(jobId)}`);
      const data = await readJson(response);
      if (!response.ok) throw new Error(data.error || "Could not check video status");
      if (data.status === "failed" || data.status === "cancelled") {
        statusMessage.textContent = `Video ${data.status}.`;
        return;
      }
      if (data.status === "completed" && data.contentUrl) {
        const contentResponse = await api(data.contentUrl);
        if (!contentResponse.ok) {
          const error = await readJson(contentResponse);
          throw new Error(error.error || "Could not download generated video");
        }
        const video = document.createElement("video");
        video.controls = true;
        video.src = URL.createObjectURL(await contentResponse.blob());
        statusMessage.replaceChildren(video);
        video.scrollIntoView({block:"nearest"});
        return;
      }
      statusMessage.textContent = `${copy[language].videoPending}${data.progress ? ` · ${data.progress}%` : ""}`;
    } catch (error) {
      statusMessage.textContent = `Video status error: ${error.message}`;
      return;
    }
  }
  statusMessage.textContent = "Video generation is taking longer than expected. Check the conversation again later.";
}

async function openAuth() {
  document.querySelector("#auth-modal").classList.remove("hidden");
  document.querySelector("#auth-fields").classList.toggle("hidden",Boolean(token));
  document.querySelector("#account-panel").classList.toggle("hidden",!token);
  document.querySelector("#auth-title").textContent = token ? copy[language].account : copy[language].login;
  if (token && !account) await refreshAccount();
}

async function authenticate(action) {
  const name = document.querySelector("#auth-name").value.trim();
  const email = document.querySelector("#auth-email").value.trim();
  const password = document.querySelector("#auth-password").value;
  const status = document.querySelector("#auth-status");
  status.textContent = "";
  try {
    const response = await api(`/api/auth/${action}`, {method:"POST", body:JSON.stringify({name,email,password})});
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Authentication failed");
    token = data.token;
    account = data.user;
    localStorage.setItem("kf-token", token);
    document.querySelector("#auth-modal").classList.add("hidden");
    render();
  } catch (error) { status.textContent = error.message; }
}

function logout() {
  if (!window.confirm(copy[language].logoutConfirm)) return;
  token = "";
  account = null;
  currentConversation = null;
  localStorage.removeItem("kf-token");
  document.querySelector("#auth-modal").classList.add("hidden");
  render();
}

async function refreshAccount() {
  if (!token) return;
  try {
    const response = await api("/api/me");
    if (response.status === 401) {
      token = "";
      account = null;
      localStorage.removeItem("kf-token");
      render();
      return;
    }
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || copy[language].accountLoadFailed);
    account = data;
    const summary = document.querySelector("#account-summary");
    if (summary) summary.textContent = `${account.name} · ${account.email} · ${account.plan} · ${account.points} ${copy[language].points}`;
    document.querySelector("#auth-fields")?.classList.add("hidden");
    document.querySelector("#account-panel")?.classList.remove("hidden");
    document.querySelector("#auth-title").textContent = copy[language].account;
    document.querySelector("#owner-panel")?.classList.toggle("hidden",account.role !== "owner");
    refreshUserTopups();
    if (account.role === "owner") refreshOwnerDashboard();
  } catch (error) {
    setAccountStatus(error.message || copy[language].apiUnavailable);
  }
}

async function redeemGift(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const status = document.querySelector("#account-status");
  status.textContent = "";
  try {
    const response = await api("/api/gifts/redeem",{
      method:"POST",
      body:JSON.stringify({code:document.querySelector("#gift-code").value.trim()}),
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Gift redemption failed");
    status.textContent = data.message;
    form.reset();
    await refreshAccount();
    await refreshUsage();
  } catch (error) {
    status.textContent = error.message || copy[language].apiUnavailable;
  }
}

async function submitTopup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const status = document.querySelector("#account-status");
  status.textContent = "";
  try {
    const response = await api("/api/topups",{
      method:"POST",
      body:JSON.stringify({
        amount:Number(document.querySelector("#topup-amount").value),
        reference:document.querySelector("#topup-reference").value.trim(),
      }),
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Top-up request failed");
    status.textContent = data.message;
    form.reset();
    refreshUserTopups();
  } catch (error) {
    status.textContent = error.message || copy[language].apiUnavailable;
  }
}

async function refreshUserTopups() {
  const container = document.querySelector("#user-topups");
  if (!container || !token) return;
  try {
    const response = await api("/api/topups");
    const rows = await readJson(response);
    if (!response.ok) throw new Error(rows.error || "Could not load top-up requests");
    container.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = copy[language].pendingTopups;
    container.appendChild(heading);
    rows.forEach((row) => {
      const item = document.createElement("p");
      item.textContent = `${row.amount} · ${row.status} · ${row.created_at}`;
      container.appendChild(item);
    });
  } catch (error) {
    setAccountStatus(error.message || copy[language].apiUnavailable);
  }
}

async function createGift(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const status = document.querySelector("#account-status");
  status.textContent = "";
  try {
    const response = await api("/api/admin/gifts",{
      method:"POST",
      body:JSON.stringify({
        code:document.querySelector("#owner-gift-code").value.trim(),
        points:Number(document.querySelector("#owner-gift-points").value),
        plan:document.querySelector("#owner-gift-plan").value || null,
      }),
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Could not create gift code");
    status.textContent = `${copy[language].createGift}: ${data.code}`;
    form.reset();
    document.querySelector("#owner-gift-points").value = "0";
    refreshOwnerDashboard();
  } catch (error) {
    status.textContent = error.message || copy[language].apiUnavailable;
  }
}

function appendAdminText(container, text) {
  const row = document.createElement("p");
  row.textContent = text;
  container.appendChild(row);
  return row;
}

function addAdminButton(parent, text, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.onclick = action;
  parent.appendChild(button);
}

async function refreshOwnerDashboard() {
  if (account?.role !== "owner") return;
  const status = document.querySelector("#account-status");
  try {
    const [usersResponse,topupsResponse,auditResponse] = await Promise.all([
      api("/api/admin/users"),api("/api/admin/topups"),api("/api/admin/audit"),
    ]);
    const [users,topups,logs] = await Promise.all([
      readJson(usersResponse),readJson(topupsResponse),readJson(auditResponse),
    ]);
    for (const [response,data] of [
      [usersResponse,users],[topupsResponse,topups],[auditResponse,logs],
    ]) {
      if (!response.ok) throw new Error(data.error || "Could not load owner dashboard");
    }
    const usersBox = document.querySelector("#owner-users");
    usersBox.replaceChildren();
    users.forEach((user) => {
      const row = appendAdminText(usersBox,`${user.name} · ${user.email} · ${user.plan} · ${user.points} pts`);
      addAdminButton(row,"Set points",async () => {
        const value = window.prompt("Set points",String(user.points));
        if (value === null) return;
        await ownerRequest(`/api/admin/users/${user.id}/points`,{points:Number(value)});
      });
      addAdminButton(row,"Set plan",async () => {
        const plan = window.prompt("Plan (free or pro)",user.plan === "pro" ? "pro" : "free");
        if (plan === null) return;
        await ownerRequest(`/api/admin/users/${user.id}/plan`,{plan});
      });
    });
    const topupsBox = document.querySelector("#owner-topups");
    topupsBox.replaceChildren();
    topups.forEach((topup) => {
      const row = appendAdminText(topupsBox,`#${topup.id} · ${topup.name} · ${topup.amount} points · ${topup.status} · ${topup.reference || ""}`);
      if (topup.status === "pending") {
        addAdminButton(row,"Approve",() => ownerRequest(`/api/admin/topups/${topup.id}/approve`,{}));
        addAdminButton(row,"Reject",() => ownerRequest(`/api/admin/topups/${topup.id}/reject`,{}));
      }
    });
    const auditBox = document.querySelector("#owner-audit");
    auditBox.replaceChildren();
    logs.slice(0,100).forEach((log) => appendAdminText(auditBox,`#${log.id} · ${log.action} · ${log.created_at}`));
  } catch (error) {
    if (status) status.textContent = error.message || copy[language].apiUnavailable;
  }
}

async function ownerRequest(path,body) {
  const status = document.querySelector("#account-status");
  try {
    const response = await api(path,{method:"POST",body:JSON.stringify(body)});
    const data = response.status === 204 ? {} : await readJson(response);
    if (!response.ok) throw new Error(data.error || "Owner action failed");
    status.textContent = data.message || "Updated";
    await refreshOwnerDashboard();
    await refreshUsage();
  } catch (error) {
    status.textContent = error.message || copy[language].apiUnavailable;
  }
}

function setAccountStatus(message) {
  const status = document.querySelector("#account-status");
  if (status) status.textContent = message;
}

async function refreshUsage() {
  const usage = document.querySelector("#usage");
  if (!usage) return;
  if (!token) { usage.textContent = copy[language].signInRequired; return; }
  try {
    const response = await api("/api/usage");
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || copy[language].accountLoadFailed);
    usage.textContent = data.plan === "free"
      ? `Free plan · ${data.remainingToday} / ${data.limit} uses left today`
      : `${data.plan} · ${data.points} points`;
  } catch {
    usage.textContent = copy[language].apiUnavailable;
  }
}

async function refreshConversations() {
  const container = document.querySelector("#conversations");
  if (!container) return;
  container.innerHTML = "";
  if (!token) return;
  try {
    const response = await api("/api/conversations");
    const conversations = await readJson(response);
    if (!response.ok) throw new Error(conversations.error || "Could not load conversations");
    conversations.forEach((conversation) => {
      const button = document.createElement("button");
      button.className = "conversation";
      button.textContent = conversation.title;
      button.onclick = () => loadConversation(conversation.id);
      container.appendChild(button);
    });
  } catch (error) {
    container.textContent = error.message || copy[language].apiUnavailable;
  }
}

async function loadConversation(id) {
  currentConversation = id;
  document.querySelector("#welcome").classList.add("hidden");
  document.querySelector("#messages").innerHTML = "";
  try {
    const response = await api(`/api/conversations/${id}`);
    const messages = await readJson(response);
    if (!response.ok) throw new Error(messages.error || "Could not load conversation");
    messages.forEach((message) => addMessage(message.role, message.content));
  } catch (error) {
    addMessage("assistant",error.message || copy[language].apiUnavailable);
  }
}

async function toggleVoice() {
  const button = document.querySelector("#voice-button");
  if (voicePeer) {
    voiceStream?.getTracks().forEach((track) => track.stop());
    voicePeer.close();
    voicePeer = null;
    voiceStream = null;
    button.classList.remove("recording");
    addMessage("assistant", "Voice session ended.");
    return;
  }
  if (!token) { openAuth(); return; }
  try {
    button.classList.add("recording");
    document.querySelector("#welcome").classList.add("hidden");
    const sessionResponse = await api("/api/voice/session", {method:"POST", body:"{}"});
    const session = await readJson(sessionResponse);
    if (!sessionResponse.ok) throw new Error(session.error || "Could not create voice session");

    voiceStream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    voicePeer = new RTCPeerConnection();
    voiceStream.getTracks().forEach((track) => voicePeer.addTrack(track, voiceStream));
    voicePeer.ontrack = (event) => {
      let audio = document.querySelector("#realtime-audio");
      if (!audio) {
        audio = document.createElement("audio");
        audio.id = "realtime-audio";
        audio.autoplay = true;
        document.body.appendChild(audio);
      }
      audio.srcObject = event.streams[0];
    };
    const offer = await voicePeer.createOffer();
    await voicePeer.setLocalDescription(offer);
    const sdpResponse = await fetch(`${session.apiBase}/v1/realtime/calls`, {
      method:"POST",
      headers:{
        Authorization:`Bearer ${session.clientSecret}`,
        "Content-Type":"application/sdp",
      },
      body:offer.sdp,
    });
    if (!sdpResponse.ok) throw new Error(`Realtime connection failed: ${sdpResponse.status}`);
    await voicePeer.setRemoteDescription({type:"answer", sdp:await sdpResponse.text()});
    addMessage("assistant", "Voice session active. Speak naturally; use the microphone button to end.");
  } catch (error) {
    button.classList.remove("recording");
    voicePeer?.close();
    voicePeer = null;
    voiceStream?.getTracks().forEach((track) => track.stop());
    voiceStream = null;
    voicePeer = null;
    addMessage("assistant", `Voice error: ${error.message}`);
  }
}

render();
