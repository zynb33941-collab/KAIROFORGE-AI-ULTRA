// The one backend: same origin on the web, the Railway server inside the installed app.
// The installed app is built with VITE_API_URL: the public address of the one server.
const NATIVE_DEFAULT = "https://kairoforge-ai-ultra-production-690a1b2a.up.railway.app";
export const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
export const apiBase = (import.meta.env.VITE_API_URL || (isNative ? NATIVE_DEFAULT : "")).replace(/\/$/, "");

export const session = {
  token:localStorage.getItem("zv-token") || "",
  set(token) {
    this.token = token;
    if (token) localStorage.setItem("zv-token", token);
    else localStorage.removeItem("zv-token");
  },
};

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** fetch with auth, a time limit and errors that say what happened. */
export async function api(path, {method, json, form, signal, blob, timeout = 180_000} = {}) {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort("timeout"), timeout);
  const cancel = () => limit.abort("cancel");
  signal?.addEventListener("abort", cancel);
  try {
    if (signal?.aborted) cancel();
    const response = await fetch(`${apiBase}${path}`, {
      method:method || (json || form ? "POST" : "GET"),
      headers:{
        ...(json ? {"Content-Type":"application/json"} : {}),
        ...(session.token ? {Authorization:`Bearer ${session.token}`} : {}),
      },
      body:form || (json ? JSON.stringify(json) : undefined),
      signal:limit.signal,
    });
    if (response.ok && blob) return await response.blob();
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(data?.error || `HTTP ${response.status}`, response.status);
    if (data === null) throw new ApiError("Bad server response", response.status, "server");
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (signal?.aborted) throw new ApiError("Cancelled", 0, "cancel");
    if (limit.signal.aborted) throw new ApiError("Timed out", 0, "timeout");
    throw new ApiError("Network error", 0, navigator.onLine ? "server" : "offline");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
