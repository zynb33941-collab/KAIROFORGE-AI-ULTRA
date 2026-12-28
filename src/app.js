import "./styles.css";

const savedLanguage = localStorage.getItem("kf-language") || "en";
let language = savedLanguage;
let token = localStorage.getItem("kf-token") || "";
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
  },
  ar: {
    newChat:"محادثة جديدة", assistant:"المساعد", chat:"محادثة الذكاء", voice:"المحادثة الصوتية",
    image:"استوديو الصور", video:"استوديو الفيديو", analyze:"تحليل", writing:"كتابة",
    coding:"برمجة", translate:"ترجمة", math:"رياضيات ومدرسة", login:"تسجيل الدخول",
    account:"الحساب", welcome:"ماذا يمكنني مساعدتك في بناءه؟", subtitle:"تحدث وأنشئ وحلل وترجم وتعلم.",
    placeholder:"اسألني أي شيء...",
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
                ${feature("chat","💬",t.chat,"General intelligence")}
                ${feature("voice","◉",t.voice,"Live microphone")}
                ${feature("image","▧",t.image,"Generate images")}
                ${feature("video","▶",t.video,"Generate videos")}
                ${feature("analyze","⌕",t.analyze,"Image / PDF / files")}
                ${feature("writing","✎",t.writing,"Draft & improve")}
                ${feature("coding","‹›",t.coding,"Code & debug")}
                ${feature("translate","文",t.translate,"Arabic & English")}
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
              <input type="file" id="file-input" class="hidden" accept="image/*,.pdf,.txt,.md,.csv,.doc,.docx" />
            </div>
          </section>
        </div>
      </main>
    </div>
    <div class="modal-backdrop hidden" id="auth-modal">
      <div class="modal">
        <h2 id="auth-title">${t.login}</h2>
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
    </div>
  `;
  bindEvents();
  refreshConversations();
  refreshUsage();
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
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Request failed");
    currentConversation = data.conversationId || currentConversation;
    if (data.imageUrl) addMessage("assistant", `Generated image:<br><img src="${escapeHtml(data.imageUrl)}" alt="Generated image">`, true);
    else if (data.videoUrl) addMessage("assistant", `Generated video:<br><video controls src="${escapeHtml(data.videoUrl)}"></video>`, true);
    else addMessage("assistant", data.text || data.message);
    refreshConversations();
    refreshUsage();
  } catch (error) {
    addMessage("assistant", `Error: ${error.message}`);
  }
}

async function openAuth() {
  document.querySelector("#auth-modal").classList.remove("hidden");
  if (token) {
    document.querySelector("#auth-title").textContent = language === "ar" ? "الحساب" : "Account";
  }
}

async function authenticate(action) {
  const name = document.querySelector("#auth-name").value.trim();
  const email = document.querySelector("#auth-email").value.trim();
  const password = document.querySelector("#auth-password").value;
  const status = document.querySelector("#auth-status");
  status.textContent = "";
  try {
    const response = await api(`/api/auth/${action}`, {method:"POST", body:JSON.stringify({name,email,password})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Authentication failed");
    token = data.token;
    localStorage.setItem("kf-token", token);
    document.querySelector("#auth-modal").classList.add("hidden");
    render();
  } catch (error) { status.textContent = error.message; }
}

async function refreshUsage() {
  const usage = document.querySelector("#usage");
  if (!usage) return;
  if (!token) { usage.textContent = "Sign in to start"; return; }
  const response = await api("/api/usage");
  if (!response.ok) { usage.textContent = ""; return; }
  const data = await response.json();
  usage.textContent = data.plan === "free"
    ? `Free plan · ${data.remainingToday} / ${data.limit} uses left today`
    : `${data.plan} · ${data.points} points`;
}

async function refreshConversations() {
  const container = document.querySelector("#conversations");
  if (!container) return;
  container.innerHTML = "";
  if (!token) return;
  const response = await api("/api/conversations");
  if (!response.ok) return;
  const conversations = await response.json();
  conversations.forEach((conversation) => {
    const button = document.createElement("button");
    button.className = "conversation";
    button.textContent = conversation.title;
    button.onclick = () => loadConversation(conversation.id);
    container.appendChild(button);
  });
}

async function loadConversation(id) {
  currentConversation = id;
  document.querySelector("#welcome").classList.add("hidden");
  document.querySelector("#messages").innerHTML = "";
  const response = await api(`/api/conversations/${id}`);
  if (!response.ok) return;
  const messages = await response.json();
  messages.forEach((message) => addMessage(message.role, message.content));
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
    const session = await sessionResponse.json();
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
    voiceStream?.getTracks().forEach((track) => track.stop());
    voiceStream = null;
    voicePeer = null;
    addMessage("assistant", `Voice error: ${error.message}`);
  }
}

render();
