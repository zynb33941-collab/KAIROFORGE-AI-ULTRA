import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const env = process.env;
const port = Number(env.PORT || 8787);
const isProduction = env.NODE_ENV === "production";
if (isProduction && (!env.JWT_SECRET || env.JWT_SECRET.length < 32)) {
  throw new Error("Production requires a JWT_SECRET of at least 32 characters");
}
if (isProduction && !env.APP_ORIGIN) {
  throw new Error("Production requires APP_ORIGIN to restrict cross-origin API access");
}
const jwtSecret = env.JWT_SECRET || randomBytes(32).toString("base64url");
const allowedOrigins = env.APP_ORIGIN
  ? env.APP_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean)
  : ["http://localhost:5173","http://127.0.0.1:5173","https://localhost","capacitor://localhost"];
const databasePath = path.resolve(root, env.DATABASE_PATH || "./data/kairoforge.sqlite");
fs.mkdirSync(path.dirname(databasePath), {recursive:true});
const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    plan TEXT NOT NULL DEFAULT 'free',
    points INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT 'New conversation',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    UNIQUE(user_id, date),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS gift_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    points INTEGER NOT NULL,
    plan TEXT,
    used_by INTEGER,
    used_at TEXT,
    FOREIGN KEY(used_by) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS topup_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    reference TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS video_jobs (
    job_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    conversation_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    action TEXT NOT NULL,
    target_id INTEGER,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

async function seedOwner() {
  if (!env.OWNER_EMAIL || !env.OWNER_PASSWORD) return;
  const email = env.OWNER_EMAIL.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(env.OWNER_PASSWORD, 12);
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    db.prepare("UPDATE users SET password_hash = ?, role = 'owner', plan = 'owner' WHERE id = ?").run(passwordHash,existing.id);
    return;
  }
  db.prepare(
    "INSERT INTO users(name,email,password_hash,role,plan) VALUES(?,?,?,?,?)"
  ).run("Owner", email, passwordHash, "owner", "owner");
}

const app = express();
app.disable("x-powered-by");
app.use(helmet({contentSecurityPolicy:false, crossOriginEmbedderPolicy:false}));
app.use(cors({
  origin(origin,callback) {
    callback(null,!origin || allowedOrigins.includes(origin));
  },
  credentials:true,
}));
app.use(express.json({limit:"2mb"}));
app.use("/api/", rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders:true,
  legacyHeaders:false,
}));
app.use("/api/auth/", rateLimit({
  windowMs:15 * 60 * 1000,
  limit:20,
  standardHeaders:true,
  legacyHeaders:false,
  message:{error:"Too many authentication attempts. Try again later."},
}));

const upload = multer({
  storage:multer.memoryStorage(),
  limits:{fileSize:20 * 1024 * 1024, files:1},
});

function userToken(user) {
  return jwt.sign({sub:user.id, role:user.role}, jwtSecret, {expiresIn:"30d"});
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({error:"Authentication required"});
  try {
    const payload = jwt.verify(token, jwtSecret);
    const user = db.prepare("SELECT id,name,email,role,plan,points FROM users WHERE id = ?").get(payload.sub);
    if (!user) return res.status(401).json({error:"Account no longer exists"});
    req.user = user;
    next();
  } catch {
    return res.status(401).json({error:"Session expired or invalid"});
  }
}

function ownerRequired(req, res, next) {
  if (req.user.role !== "owner") return res.status(403).json({error:"Owner access required"});
  next();
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function getOrCreateUsage(userId) {
  const date = today();
  db.prepare("INSERT OR IGNORE INTO usage(user_id,date,count) VALUES(?,?,0)").run(userId,date);
  return db.prepare("SELECT count FROM usage WHERE user_id = ? AND date = ?").get(userId,date);
}

function reserveUsage(user, res) {
  if (user.plan !== "free") return true;
  const date = today();
  db.prepare("INSERT OR IGNORE INTO usage(user_id,date,count) VALUES(?,?,0)").run(user.id,date);
  const result = db.prepare(
    "UPDATE usage SET count = count + 1 WHERE user_id = ? AND date = ? AND count < 5"
  ).run(user.id,date);
  if (!result.changes) {
    res.status(429).json({error:"The free daily limit of 5 uses has been reached. Try again tomorrow."});
    return false;
  }
  return true;
}

function releaseUsage(user) {
  if (user.plan !== "free") return;
  const date = today();
  db.prepare("UPDATE usage SET count = MAX(0,count - 1) WHERE user_id = ? AND date = ?").run(user.id,date);
}

function inTransaction(operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function audit(actorId, action, targetId = null, details = null) {
  db.prepare(
    "INSERT INTO audit_logs(actor_id,action,target_id,details) VALUES(?,?,?,?)"
  ).run(actorId, action, targetId, details ? JSON.stringify(details) : null);
}

app.get("/api/health", (_req, res) => {
  try {
    db.prepare("SELECT 1").get();
    res.json({
    status:"ok",
    database:"ok",
    geminiConfigured:Boolean(env.GEMINI_API_KEY),
    openAiConfigured:Boolean(env.OPENAI_API_KEY),
    });
  } catch (error) {
    res.status(503).json({status:"unavailable",database:"error",error:error.message});
  }
});

app.post("/api/auth/register", async (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 80);
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (name.length < 2) return res.status(400).json({error:"Name must contain at least 2 characters"});
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"Enter a valid email address"});
  if (password.length < 8) return res.status(400).json({error:"Password must contain at least 8 characters"});
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
    return res.status(409).json({error:"An account with this email already exists"});
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const result = db.prepare(
    "INSERT INTO users(name,email,password_hash,role,plan) VALUES(?,?,?,?,?)"
  ).run(name,email,passwordHash,"user","free");
  const user = db.prepare("SELECT id,name,email,role,plan,points FROM users WHERE id = ?").get(result.lastInsertRowid);
  audit(user.id,"account.registered",user.id,{email});
  res.status(201).json({token:userToken(user),user});
});

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user || !(await bcrypt.compare(password,user.password_hash))) {
    return res.status(401).json({error:"Incorrect email or password"});
  }
  const publicUser = db.prepare("SELECT id,name,email,role,plan,points FROM users WHERE id = ?").get(user.id);
  audit(user.id,"account.login",user.id);
  res.json({token:userToken(publicUser),user:publicUser});
});

app.get("/api/me", authRequired, (req,res) => res.json(req.user));

app.get("/api/usage", authRequired, (req,res) => {
  const usage = getOrCreateUsage(req.user.id);
  res.json({
    plan:req.user.plan,
    points:req.user.points,
    limit:req.user.plan === "free" ? 5 : null,
    remainingToday:req.user.plan === "free" ? Math.max(0,5-usage.count) : null,
  });
});

function conversationForUser(userId, conversationId, title) {
  if (conversationId) {
    const conversation = db.prepare(
      "SELECT id FROM conversations WHERE id = ? AND user_id = ?"
    ).get(conversationId,userId);
    if (conversation) return conversation.id;
  }
  const result = db.prepare(
    "INSERT INTO conversations(user_id,title) VALUES(?,?)"
  ).run(userId,title || "New conversation");
  return result.lastInsertRowid;
}

async function callGemini(prompt, parts = []) {
  if (!env.GEMINI_API_KEY) {
    const error = new Error("Gemini API key is not configured. Add GEMINI_API_KEY to the server environment.");
    error.status = 503;
    throw error;
  }
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
    {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        contents:[{role:"user",parts:[{text:prompt},...parts]}],
        generationConfig:{temperature:0.7},
      }),
    }
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Gemini request failed (${response.status})`);
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("")?.trim();
  if (!text) throw new Error("Gemini returned no text response");
  return text;
}

async function callOpenAiText(prompt) {
  if (!env.OPENAI_API_KEY) {
    const error = new Error("No text provider is configured. Add GEMINI_API_KEY or OPENAI_API_KEY.");
    error.status = 503;
    throw error;
  }
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method:"POST",
    headers:{
      Authorization:`Bearer ${env.OPENAI_API_KEY}`,
      "Content-Type":"application/json",
    },
    body:JSON.stringify({
      model:env.OPENAI_TEXT_MODEL || "gpt-4o-mini",
      messages:[{role:"user",content:prompt}],
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `OpenAI request failed (${response.status})`);
  return data.choices?.[0]?.message?.content?.trim();
}

async function generateText(prompt) {
  if (env.GEMINI_API_KEY) return callGemini(prompt);
  return callOpenAiText(prompt);
}

app.post("/api/chat", authRequired, async (req,res) => {
  const prompt = String(req.body.prompt || "").trim();
  if (!prompt) return res.status(400).json({error:"Prompt is required"});
  if (prompt.length > 20000) return res.status(413).json({error:"Prompt exceeds the 20,000 character limit"});
  if (!reserveUsage(req.user,res)) return;
  const modePrompts = {
    writing:"You are a professional writing assistant. Improve clarity and preserve the user's intent.",
    coding:"You are a senior software engineer. Give correct, secure, practical code guidance.",
    translate:"You are a professional Arabic-English translator. Preserve meaning and natural style.",
    math:"You are a patient mathematics and school tutor. Explain steps clearly.",
  };
  const prefix = modePrompts[req.body.mode] ? `${modePrompts[req.body.mode]}\n\n` : "";
  let providerSucceeded = false;
  try {
    const text = await generateText(prefix + prompt);
    providerSucceeded = true;
    const conversationId = conversationForUser(req.user.id,req.body.conversationId,prompt.slice(0,60));
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"user",prompt);
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"assistant",text);
    audit(req.user.id,"ai.chat",conversationId,{mode:req.body.mode || "chat"});
    res.json({text,conversationId});
  } catch (error) {
    if (!providerSucceeded) releaseUsage(req.user);
    res.status(error.status || 502).json({error:error.message});
  }
});

app.post("/api/analyze", authRequired, upload.single("file"), async (req,res) => {
  const prompt = String(req.body.prompt || "Analyze this file in detail.").trim();
  if (!req.file) return res.status(400).json({error:"A file is required"});
  if (prompt.length > 20000) return res.status(413).json({error:"Prompt exceeds the 20,000 character limit"});
  const isImageOrPdf = req.file.mimetype.startsWith("image/") || req.file.mimetype === "application/pdf";
  const isText = req.file.mimetype.startsWith("text/") ||
    /\.(txt|md|csv|json|js|ts|html|css|xml|yaml|yml)$/i.test(req.file.originalname);
  if (!isImageOrPdf && !isText) {
    return res.status(415).json({error:"This file type is not supported for direct document analysis"});
  }
  if (isImageOrPdf && !env.GEMINI_API_KEY) {
    return res.status(503).json({error:"Image and PDF analysis requires GEMINI_API_KEY"});
  }
  if (!reserveUsage(req.user,res)) return;
  let providerSucceeded = false;
  try {
    let text;
    if (isImageOrPdf) {
      text = await callGemini(prompt,[{
        inlineData:{mimeType:req.file.mimetype,data:req.file.buffer.toString("base64")},
      }]);
    } else {
      text = await generateText(`Analyze the following uploaded file named "${req.file.originalname}".\n\n${req.file.buffer.toString("utf8").slice(0,150000)}\n\nUser request: ${prompt}`);
    }
    providerSucceeded = true;
    const conversationId = conversationForUser(req.user.id,req.body.conversationId,`Analysis: ${req.file.originalname}`);
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"user",`[File: ${req.file.originalname}] ${prompt}`);
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"assistant",text);
    audit(req.user.id,"file.analyzed",conversationId,{fileName:req.file.originalname});
    res.json({text,conversationId});
  } catch (error) {
    if (!providerSucceeded) releaseUsage(req.user);
    res.status(error.status || 502).json({error:error.message});
  }
});

app.post("/api/image", authRequired, async (req,res) => {
  const prompt = String(req.body.prompt || "").trim();
  if (!prompt) return res.status(400).json({error:"Image description is required"});
  if (prompt.length > 20000) return res.status(413).json({error:"Prompt exceeds the 20,000 character limit"});
  if (!env.OPENAI_API_KEY) {
    return res.status(503).json({error:"Image generation is not configured. Add OPENAI_API_KEY to the server environment."});
  }
  if (!reserveUsage(req.user,res)) return;
  let providerSucceeded = false;
  try {
    const response = await fetch("https://api.openai.com/v1/images/generations",{
      method:"POST",
      headers:{
        Authorization:`Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type":"application/json",
      },
      body:JSON.stringify({
        model:env.OPENAI_IMAGE_MODEL || "gpt-image-1",
        prompt,
        size:req.body.size || "1024x1024",
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `Image generation failed (${response.status})`);
    const item = data.data?.[0];
    if (!item) throw new Error("The image provider returned no image");
    const imageUrl = item.url || (item.b64_json ? `data:image/png;base64,${item.b64_json}` : "");
    if (!imageUrl) throw new Error("The image provider returned an unsupported response");
    providerSucceeded = true;
    const conversationId = conversationForUser(req.user.id,req.body.conversationId,"Image generation");
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"user",`Generate image: ${prompt}`);
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"assistant",`![Generated image](${imageUrl})`);
    audit(req.user.id,"image.generated",conversationId);
    res.json({imageUrl,conversationId});
  } catch (error) {
    if (!providerSucceeded) releaseUsage(req.user);
    res.status(error.status || 502).json({error:error.message});
  }
});

app.post("/api/video", authRequired, async (req,res) => {
  const prompt = String(req.body.prompt || "").trim();
  if (!prompt) return res.status(400).json({error:"Video description is required"});
  if (prompt.length > 20000) return res.status(413).json({error:"Prompt exceeds the 20,000 character limit"});
  if (!env.OPENAI_API_KEY) {
    return res.status(503).json({error:"Video generation is not configured. Add OPENAI_API_KEY to the server environment."});
  }
  if (!reserveUsage(req.user,res)) return;
  let providerSucceeded = false;
  try {
    const response = await fetch("https://api.openai.com/v1/videos",{
      method:"POST",
      headers:{
        Authorization:`Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type":"application/json",
      },
      body:JSON.stringify({
        model:env.OPENAI_VIDEO_MODEL || "sora-2",
        prompt,
        size:req.body.size || "1280x720",
        seconds:req.body.seconds || 8,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `Video generation failed (${response.status})`);
    if (!data.id) throw new Error("Video generation started but no job ID was returned");
    providerSucceeded = true;
    const conversationId = conversationForUser(req.user.id,req.body.conversationId,"Video generation");
    db.prepare("INSERT INTO video_jobs(job_id,user_id,conversation_id) VALUES(?,?,?)").run(data.id,req.user.id,conversationId);
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"user",`Generate video: ${prompt}`);
    db.prepare("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)").run(conversationId,"assistant",`Video generation job ${data.id} started.`);
    audit(req.user.id,"video.started",conversationId,{jobId:data.id});
    res.status(202).json({
      videoUrl:null,
      jobId:data.id,
      status:data.status || "queued",
      message:`Video generation started. Job ID: ${data.id}`,
      conversationId,
    });
  } catch (error) {
    if (!providerSucceeded) releaseUsage(req.user);
    res.status(error.status || 502).json({error:error.message});
  }
});

app.get("/api/video/:id", authRequired, async (req,res) => {
  if (!env.OPENAI_API_KEY) return res.status(503).json({error:"OPENAI_API_KEY is not configured"});
  const job = db.prepare("SELECT job_id FROM video_jobs WHERE job_id = ? AND user_id = ?").get(req.params.id,req.user.id);
  if (!job) return res.status(404).json({error:"Video job not found"});
  try {
    const response = await fetch(`https://api.openai.com/v1/videos/${encodeURIComponent(req.params.id)}`,{
      headers:{Authorization:`Bearer ${env.OPENAI_API_KEY}`},
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `Could not retrieve video job (${response.status})`);
    res.json({
      id:data.id,
      status:data.status,
      progress:data.progress,
      expiresAt:data.expires_at,
      contentUrl:data.status === "completed" ? `/api/video/${encodeURIComponent(data.id)}/content` : null,
    });
  } catch (error) {
    res.status(502).json({error:error.message});
  }
});

app.get("/api/video/:id/content", authRequired, async (req,res) => {
  if (!env.OPENAI_API_KEY) return res.status(503).json({error:"OPENAI_API_KEY is not configured"});
  const job = db.prepare("SELECT job_id FROM video_jobs WHERE job_id = ? AND user_id = ?").get(req.params.id,req.user.id);
  if (!job) return res.status(404).json({error:"Video job not found"});
  try {
    const response = await fetch(`https://api.openai.com/v1/videos/${encodeURIComponent(job.job_id)}/content`,{
      headers:{Authorization:`Bearer ${env.OPENAI_API_KEY}`},
      signal:AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error?.message || `Could not download video (${response.status})`);
    }
    res.set("Content-Type",response.headers.get("content-type") || "video/mp4");
    res.set("Cache-Control","private, no-store");
    res.send(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.status(502).json({error:error.message});
  }
});

app.post("/api/voice/session", authRequired, async (req,res) => {
  if (!env.OPENAI_API_KEY) {
    return res.status(503).json({error:"Real-time voice is not configured. Add OPENAI_API_KEY to the server environment."});
  }
  try {
    const response = await fetch("https://api.openai.com/v1/realtime/sessions",{
      method:"POST",
      headers:{
        Authorization:`Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type":"application/json",
      },
      body:JSON.stringify({
        model:env.OPENAI_REALTIME_MODEL || "gpt-4o-mini-realtime-preview",
        voice:"marin",
        modalities:["text","audio"],
        instructions:"Be concise, helpful, and natural. Respond in the user's language. Stop speaking immediately when interrupted.",
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `Realtime session failed (${response.status})`);
    if (!data.client_secret?.value) throw new Error("Realtime provider returned no ephemeral client secret");
    audit(req.user.id,"voice.session",null);
    res.json({
      clientSecret:data.client_secret.value,
      apiBase:env.OPENAI_REALTIME_API_BASE || "https://api.openai.com",
    });
  } catch (error) {
    res.status(502).json({error:error.message});
  }
});

app.get("/api/conversations", authRequired, (req,res) => {
  const rows = db.prepare(
    "SELECT id,title,created_at FROM conversations WHERE user_id = ? ORDER BY created_at DESC"
  ).all(req.user.id);
  res.json(rows);
});

app.get("/api/conversations/:id", authRequired, (req,res) => {
  const conversation = db.prepare(
    "SELECT id FROM conversations WHERE id = ? AND user_id = ?"
  ).get(req.params.id,req.user.id);
  if (!conversation) return res.status(404).json({error:"Conversation not found"});
  const messages = db.prepare(
    "SELECT role,content,created_at FROM messages WHERE conversation_id = ? ORDER BY id ASC"
  ).all(req.params.id);
  res.json(messages);
});

app.delete("/api/conversations/:id", authRequired, (req,res) => {
  const result = db.prepare(
    "DELETE FROM conversations WHERE id = ? AND user_id = ?"
  ).run(req.params.id,req.user.id);
  if (!result.changes) return res.status(404).json({error:"Conversation not found"});
  res.status(204).end();
});

app.post("/api/gifts/redeem", authRequired, (req,res) => {
  const code = String(req.body.code || "").trim().toUpperCase();
  if (!code) return res.status(400).json({error:"Gift code is required"});
  const gift = inTransaction(() => {
    const available = db.prepare("SELECT * FROM gift_codes WHERE code = ? AND used_by IS NULL").get(code);
    if (!available) return null;
    const claimed = db.prepare(
      "UPDATE gift_codes SET used_by = ?, used_at = CURRENT_TIMESTAMP WHERE id = ? AND used_by IS NULL"
    ).run(req.user.id,available.id);
    if (!claimed.changes) return null;
    if (available.points) {
      db.prepare("UPDATE users SET points = points + ? WHERE id = ?").run(available.points,req.user.id);
    }
    if (available.plan) {
      db.prepare("UPDATE users SET plan = ? WHERE id = ?").run(available.plan,req.user.id);
    }
    audit(req.user.id,"gift.redeemed",available.id,{giftPlan:available.plan,giftPoints:available.points});
    return available;
  });
  if (!gift) return res.status(404).json({error:"Gift code is invalid or already used"});
  res.json({message:"Gift applied",points:gift.points || 0,plan:gift.plan || req.user.plan});
});

app.get("/api/topups", authRequired, (req,res) => {
  const rows = db.prepare(
    "SELECT id,amount,reference,status,created_at,reviewed_at FROM topup_requests WHERE user_id = ? ORDER BY created_at DESC"
  ).all(req.user.id);
  res.json(rows);
});

app.post("/api/topups", authRequired, (req,res) => {
  const amount = Number(req.body.amount);
  const reference = String(req.body.reference || "").trim().slice(0,200);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000) {
    return res.status(400).json({error:"Enter a whole-number top-up amount between 1 and 1,000,000,000"});
  }
  const result = db.prepare(
    "INSERT INTO topup_requests(user_id,amount,reference) VALUES(?,?,?)"
  ).run(req.user.id,amount,reference);
  audit(req.user.id,"topup.requested",result.lastInsertRowid,{amount,reference});
  res.status(201).json({id:result.lastInsertRowid,status:"pending",message:"Top-up request submitted for owner review"});
});

app.get("/api/admin/users", authRequired, ownerRequired, (_req,res) => {
  const users = db.prepare(
    "SELECT id,name,email,role,plan,points,created_at FROM users ORDER BY created_at DESC"
  ).all();
  res.json(users);
});

app.post("/api/admin/users/:id/points", authRequired, ownerRequired, (req,res) => {
  const points = Number(req.body.points);
  if (!Number.isSafeInteger(points) || points < 0 || points > 1_000_000_000) {
    return res.status(400).json({error:"Points must be a whole number between 0 and 1,000,000,000"});
  }
  const result = db.prepare("UPDATE users SET points = ? WHERE id = ?").run(points,req.params.id);
  if (!result.changes) return res.status(404).json({error:"User not found"});
  audit(req.user.id,"points.updated",Number(req.params.id),{points});
  res.json({message:"Points updated"});
});

app.post("/api/admin/users/:id/plan", authRequired, ownerRequired, (req,res) => {
  const plan = String(req.body.plan || "").trim();
  if (!["free","pro"].includes(plan)) return res.status(400).json({error:"Plan must be free or pro"});
  const result = db.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan,req.params.id);
  if (!result.changes) return res.status(404).json({error:"User not found"});
  audit(req.user.id,"plan.updated",Number(req.params.id),{plan});
  res.json({message:"Plan updated"});
});

app.post("/api/admin/gifts", authRequired, ownerRequired, (req,res) => {
  const code = String(req.body.code || "").trim().toUpperCase();
  const points = Number(req.body.points || 0);
  const plan = req.body.plan ? String(req.body.plan) : null;
  if (!code || code.length > 64) return res.status(400).json({error:"A valid gift code is required"});
  if (!Number.isSafeInteger(points) || points < 0 || points > 1_000_000_000) {
    return res.status(400).json({error:"Points must be a whole number between 0 and 1,000,000,000"});
  }
  if (plan && !["free","pro"].includes(plan)) return res.status(400).json({error:"Gift plan must be free or pro"});
  if (points === 0 && !plan) return res.status(400).json({error:"A gift must include points or a plan"});
  try {
    const result = db.prepare(
      "INSERT INTO gift_codes(code,points,plan) VALUES(?,?,?)"
    ).run(code,points,plan);
    audit(req.user.id,"gift.created",result.lastInsertRowid,{points,plan});
    res.status(201).json({code,points,plan});
  } catch {
    res.status(409).json({error:"That gift code already exists"});
  }
});

app.get("/api/admin/topups", authRequired, ownerRequired, (_req,res) => {
  const rows = db.prepare(`
    SELECT t.*,u.name,u.email
    FROM topup_requests t JOIN users u ON u.id=t.user_id
    ORDER BY t.created_at DESC
  `).all();
  res.json(rows);
});

app.post("/api/admin/topups/:id/approve", authRequired, ownerRequired, (req,res) => {
  const result = inTransaction(() => {
    const topup = db.prepare("SELECT * FROM topup_requests WHERE id = ?").get(req.params.id);
    if (!topup) return {status:"missing"};
    const updated = db.prepare(
      "UPDATE topup_requests SET status='approved',reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'"
    ).run(topup.id);
    if (!updated.changes) return {status:"reviewed"};
    db.prepare("UPDATE users SET points = points + ? WHERE id = ?").run(topup.amount,topup.user_id);
    audit(req.user.id,"topup.approved",topup.id,{amount:topup.amount,userId:topup.user_id});
    return {status:"approved"};
  });
  if (result.status === "missing") return res.status(404).json({error:"Top-up request not found"});
  if (result.status === "reviewed") return res.status(409).json({error:"Top-up request was already reviewed"});
  res.json({message:"Top-up approved"});
});

app.post("/api/admin/topups/:id/reject", authRequired, ownerRequired, (req,res) => {
  const result = inTransaction(() => {
    const topup = db.prepare("SELECT * FROM topup_requests WHERE id = ?").get(req.params.id);
    if (!topup) return {status:"missing"};
    const updated = db.prepare(
      "UPDATE topup_requests SET status='rejected',reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'"
    ).run(topup.id);
    if (!updated.changes) return {status:"reviewed"};
    audit(req.user.id,"topup.rejected",topup.id,{userId:topup.user_id});
    return {status:"rejected"};
  });
  if (result.status === "missing") return res.status(404).json({error:"Top-up request not found"});
  if (result.status === "reviewed") return res.status(409).json({error:"Top-up request was already reviewed"});
  res.json({message:"Top-up rejected"});
});

app.get("/api/admin/audit", authRequired, ownerRequired, (_req,res) => {
  const rows = db.prepare("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 500").all();
  res.json(rows);
});

const distDir = path.join(root,"dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir,{maxAge:"1h"}));
  app.get("/{*splat}", (_req,res) => res.sendFile(path.join(distDir,"index.html")));
}

app.use((error,_req,res,_next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({error:error.code === "LIMIT_FILE_SIZE" ? "File exceeds the 20 MB limit" : error.message});
  }
  console.error(error);
  res.status(500).json({error:"An unexpected server error occurred"});
});

export {app,db};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await seedOwner();
  app.listen(port,"0.0.0.0",() => {
    console.log(`KAIROFORGE API listening on http://0.0.0.0:${port}`);
  });
}
