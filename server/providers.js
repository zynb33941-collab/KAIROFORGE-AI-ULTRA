// Calls to the AI providers. Keys stay on the server and travel in headers only.
const env = process.env;
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const OPENAI = "https://api.openai.com/v1";

export class ProviderError extends Error {
  constructor(message, status = 502, retryable = false) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

async function request(url, init, label, timeoutMs = 90_000) {
  let response;
  try {
    response = await fetch(url, {...init, signal:AbortSignal.timeout(timeoutMs)});
  } catch (error) {
    if (error.name === "TimeoutError") throw new ProviderError(`${label} timed out. Try again.`, 504, true);
    throw new ProviderError(`Could not reach ${label}. Check the server's network.`);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data.error?.message || `${label} request failed (${response.status})`;
    // Some provider errors quote the offending key; never pass that through.
    // Overloaded, out of quota or retired: another model may still answer.
    throw new ProviderError(message.replace(/(sk-|AIza)[\w*-]+/g, "[key]"), response.status === 429 ? 429 : 502,
      [404, 429, 500, 503].includes(response.status));
  }
  return response;
}

const geminiHeaders = () => ({"Content-Type":"application/json", "x-goog-api-key":env.GEMINI_API_KEY});
const openAiHeaders = () => ({"Content-Type":"application/json", Authorization:`Bearer ${env.OPENAI_API_KEY}`});

async function gemini(path, body, timeoutMs) {
  const response = await request(`${GEMINI}/${path}`, {method:"POST", headers:geminiHeaders(), body:JSON.stringify(body)}, "Gemini", timeoutMs);
  return response.json();
}

const resting = new Map(); // model -> time until which it is skipped

/** generateContent on the preferred model, falling back when it is unavailable. */
async function generateContent(body, timeoutMs = 30_000) {
  const models = [...new Set([env.GEMINI_MODEL || "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash"])];
  const ready = models.filter((model) => !(resting.get(model) > Date.now()));
  let failure;
  for (const model of ready.length ? ready : models) {
    try {
      return await gemini(`models/${encodeURIComponent(model)}:generateContent`, body, timeoutMs);
    } catch (error) {
      if (!error.retryable) throw error;
      resting.set(model, Date.now() + 2 * 60_000);
      failure = error;
    }
  }
  throw failure;
}

/**
 * One assistant turn.
 * history: [{role:"user"|"assistant", content}], parts: inline files for this turn.
 * Returns {text, call:{name,args}|null}.
 */
export async function generateReply({system, history = [], prompt, parts = [], tools = []}) {
  if (env.GEMINI_API_KEY) {
    const data = await generateContent({
      systemInstruction:{parts:[{text:system}]},
      contents:[
        ...history.map((m) => ({role:m.role === "assistant" ? "model" : "user", parts:[{text:m.content}]})),
        {role:"user", parts:[{text:prompt}, ...parts]},
      ],
      ...(tools.length ? {tools:[{functionDeclarations:tools}]} : {}),
    });
    const out = data.candidates?.[0]?.content?.parts || [];
    const text = out.filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
    const call = out.find((p) => p.functionCall)?.functionCall || null;
    if (!text && !call) throw new ProviderError("Gemini returned no response (the request may have been blocked)");
    return {text, call:call && {name:call.name, args:call.args || {}}};
  }
  if (!env.OPENAI_API_KEY) {
    throw new ProviderError("No text provider is configured. Add GEMINI_API_KEY or OPENAI_API_KEY.", 503);
  }
  if (parts.length) throw new ProviderError("Image and PDF analysis requires GEMINI_API_KEY", 503);
  const response = await request(`${OPENAI}/chat/completions`, {
    method:"POST",
    headers:openAiHeaders(),
    body:JSON.stringify({
      model:env.OPENAI_TEXT_MODEL || "gpt-4o-mini",
      messages:[{role:"system", content:system}, ...history, {role:"user", content:prompt}],
      ...(tools.length ? {tools:tools.map((tool) => ({type:"function", function:tool}))} : {}),
    }),
  }, "OpenAI");
  const message = (await response.json()).choices?.[0]?.message;
  const tool = message?.tool_calls?.[0]?.function;
  const text = message?.content?.trim() || "";
  if (!text && !tool) throw new ProviderError("OpenAI returned no response");
  let args = {};
  try { args = JSON.parse(tool?.arguments || "{}"); } catch { /* malformed tool arguments */ }
  return {text, call:tool ? {name:tool.name, args} : null};
}

export async function transcribe(buffer, mimeType, languageHint) {
  if (env.GEMINI_API_KEY) {
    const audio = {inlineData:{mimeType, data:buffer.toString("base64")}};
    const textOf = (data) => (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
    try {
      const model = encodeURIComponent(env.GEMINI_STT_MODEL || "gemini-transcribe-1");
      return textOf(await gemini(`models/${model}:generateContent`, {contents:[{role:"user", parts:[audio]}]}, 30_000));
    } catch (error) {
      if (!error.retryable) throw error;
    }
    const text = textOf(await generateContent({
      contents:[{role:"user", parts:[
        {text:`Transcribe the speech in this recording exactly as spoken. ${languageHint}
Do not translate, answer or add anything. If there is no intelligible speech, output exactly: [NO_SPEECH]`},
        audio,
      ]}],
    }));
    return text.includes("[NO_SPEECH]") ? "" : text;
  }
  if (!env.OPENAI_API_KEY) throw new ProviderError("Speech recognition is not configured. Add GEMINI_API_KEY or OPENAI_API_KEY.", 503);
  const form = new FormData();
  form.append("model", env.OPENAI_STT_MODEL || "gpt-4o-mini-transcribe");
  form.append("file", new Blob([buffer], {type:mimeType}), "speech.wav");
  const response = await request(`${OPENAI}/audio/transcriptions`, {
    method:"POST", headers:{Authorization:`Bearer ${env.OPENAI_API_KEY}`}, body:form,
  }, "OpenAI", 60_000);
  return ((await response.json()).text || "").trim();
}

// Interactions API: the generated media sits in a model_output step.
async function interaction(body, type, label, timeoutMs = 150_000) {
  const data = await gemini("interactions", body, timeoutMs);
  const item = (data.steps || [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content || [])
    .filter((content) => content.type === type && content.data)
    .pop();
  if (!item) {
    const said = (data.steps || []).flatMap((s) => s.content || []).find((c) => c.type === "text")?.text;
    throw new ProviderError(said || `The provider returned no ${label}`);
  }
  return item;
}

// Raw 16-bit PCM (audio/l16) is not playable without a WAV header.
function wav(pcm, rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function speak({text, voice, style}) {
  if (env.GEMINI_API_KEY) {
    // Each TTS model has its own quota (10 requests a day each on the free tier), so fall back across them.
    const models = [...new Set([env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview"])];
    const ready = models.filter((model) => !(resting.get(model) > Date.now()));
    let failure;
    for (const model of ready.length ? ready : models) {
      try {
        const audio = await interaction({
          model,
          input:[{type:"user_input", content:[{type:"text", text, ...(style && model.startsWith("gemini-3.8") ? {annotations:[{type:"speech_metadata", style}]} : {})}]}],
          response_format:{type:"audio"},
          generation_config:{speech_config:[{voice:voice === "female" ? "Kore" : "Charon"}]},
        }, "audio", "audio", 30_000);
        const buffer = Buffer.from(audio.data, "base64");
        const mimeType = audio.mime_type || "audio/wav";
        return /l16|pcm/i.test(mimeType)
          ? {buffer:wav(buffer, Number(/rate=(\d+)/.exec(mimeType)?.[1]) || 24000), mimeType:"audio/wav"}
          : {buffer, mimeType};
      } catch (error) {
        if (!error.retryable) throw error;
        resting.set(model, Date.now() + (/per day/i.test(error.message) ? 60 : 2) * 60_000);
        failure = error;
      }
    }
    throw failure;
  }
  if (!env.OPENAI_API_KEY) throw new ProviderError("Voice replies are not configured. Add GEMINI_API_KEY or OPENAI_API_KEY.", 503);
  const response = await request(`${OPENAI}/audio/speech`, {
    method:"POST",
    headers:openAiHeaders(),
    body:JSON.stringify({
      model:env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
      voice:voice === "female" ? "nova" : "onyx",
      input:text,
      instructions:style || undefined,
    }),
  }, "OpenAI");
  return {buffer:Buffer.from(await response.arrayBuffer()), mimeType:"audio/mpeg"};
}

async function openAiImage(prompt, size) {
  const response = await request(`${OPENAI}/images/generations`, {
    method:"POST",
    headers:openAiHeaders(),
    body:JSON.stringify({model:env.OPENAI_IMAGE_MODEL || "gpt-image-1", prompt, size:size || "1024x1024"}),
  }, "OpenAI image generation", 150_000);
  const item = (await response.json()).data?.[0];
  const url = item?.url || (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : "");
  if (!url) throw new ProviderError("The image provider returned no image");
  return url;
}

async function geminiImage(prompt, source) {
  const image = await interaction({
    model:env.GEMINI_IMAGE_MODEL || "gemini-nano-banana-2.1",
    input:[
      {type:"text", text:prompt},
      ...(source ? [{type:"image", mime_type:source.mimeType, data:source.data}] : []),
    ],
  }, "image", "image");
  return `data:${image.mime_type || "image/png"};base64,${image.data}`;
}

export const imageConfigured = () => Boolean(env.OPENAI_API_KEY || env.GEMINI_API_KEY);

/** source: {mimeType,data} of an uploaded picture to edit (Gemini only). */
export async function generateImage(prompt, {size, source} = {}) {
  if (!imageConfigured()) {
    throw new ProviderError("Image generation is not configured. Add GEMINI_API_KEY or OPENAI_API_KEY to the server.", 503);
  }
  const viaGemini = () => geminiImage(prompt, source).catch((error) => {
    if (error.status !== 429) throw error;
    throw new ProviderError("Image generation has no quota on this Gemini key. Enable billing for it in Google AI Studio.", 429);
  });
  if (source && env.GEMINI_API_KEY) return viaGemini();
  if (!env.OPENAI_API_KEY) return viaGemini();
  try {
    return await openAiImage(prompt, size);
  } catch (error) {
    if (!env.GEMINI_API_KEY) throw error;
    return viaGemini();
  }
}
