// Plans, credits, feature switches and usage records. Everything here is enforced on the server.

export const FEATURES = ["chat", "voice", "files", "images", "registration"];

const DEFAULT_SETTINGS = {
  features:Object.fromEntries(FEATURES.map((name) => [name, true])),
  textCost:1,          // credits per request once the daily allowance is spent
  imageCost:10,        // credits per image beyond the plan's daily images
  latestVersion:"3.0.0",
  downloadUrl:"",
  supportUrl:"https://t.me/V6v5V",
};

const PLAN_ID = /^[a-z][a-z0-9-]{1,19}$/;

export function createBilling(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      daily_limit INTEGER NOT NULL,
      daily_images INTEGER NOT NULL,
      credits INTEGER NOT NULL DEFAULT 0,
      days INTEGER NOT NULL DEFAULT 0,
      price TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      kind TEXT NOT NULL,
      credits INTEGER NOT NULL DEFAULT 0,
      included INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS usage_events_day ON usage_events(date, user_id);
  `);
  const seed = db.prepare("INSERT OR IGNORE INTO plans(id,name,daily_limit,daily_images,credits,days,price) VALUES(?,?,?,?,?,?,?)");
  seed.run("free", "مجانية · Free", 5, 1, 0, 0, "0");
  seed.run("pro", "برو · Pro", 200, 20, 500, 30, "");

  const today = () => new Date().toISOString().slice(0, 10);

  function settings() {
    const stored = Object.fromEntries(db.prepare("SELECT key,value FROM settings").all().map((row) => [row.key, JSON.parse(row.value)]));
    return {...DEFAULT_SETTINGS, ...stored, features:{...DEFAULT_SETTINGS.features, ...stored.features}};
  }

  function saveSettings(change) {
    const current = settings();
    const next = {};
    if (change.features) {
      next.features = {...current.features};
      for (const name of FEATURES) if (typeof change.features[name] === "boolean") next.features[name] = change.features[name];
    }
    for (const key of ["textCost", "imageCost"]) {
      if (change[key] === undefined) continue;
      const value = Number(change[key]);
      if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) throw invalid(`${key} must be a whole number`);
      next[key] = value;
    }
    if (change.latestVersion !== undefined) next.latestVersion = String(change.latestVersion).trim().slice(0, 20);
    for (const key of ["downloadUrl", "supportUrl"]) {
      if (change[key] === undefined) continue;
      const value = String(change[key]).trim().slice(0, 500);
      if (value && !/^https:\/\//.test(value)) throw invalid(`${key} must start with https://`);
      next[key] = value;
    }
    const write = db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    for (const [key, value] of Object.entries(next)) write.run(key, JSON.stringify(value));
    return settings();
  }

  const plans = () => db.prepare("SELECT * FROM plans ORDER BY daily_limit").all();
  const plan = (id) => db.prepare("SELECT * FROM plans WHERE id = ?").get(id);

  function savePlan(input) {
    const id = String(input.id || "").trim();
    if (!PLAN_ID.test(id) || id === "owner") throw invalid("Plan id must be 2-20 lowercase letters, digits or -");
    const whole = (key, fallback) => {
      const value = Number(input[key] ?? fallback);
      if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) throw invalid(`${key} must be a whole number`);
      return value;
    };
    const old = plan(id);
    db.prepare(`INSERT INTO plans(id,name,daily_limit,daily_images,credits,days,price,active) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, daily_limit=excluded.daily_limit, daily_images=excluded.daily_images,
      credits=excluded.credits, days=excluded.days, price=excluded.price, active=excluded.active`).run(
      id,
      String(input.name ?? old?.name ?? id).trim().slice(0, 40) || id,
      whole("daily_limit", old?.daily_limit ?? 5),
      whole("daily_images", old?.daily_images ?? 0),
      whole("credits", old?.credits ?? 0),
      id === "free" ? 0 : whole("days", old?.days ?? 30),
      String(input.price ?? old?.price ?? "").trim().slice(0, 40),
      id === "free" || input.active !== false ? 1 : 0,
    );
    return plan(id);
  }

  /** Puts a user on a plan: sets the expiry and grants the plan's credits. */
  function assignPlan(userId, id) {
    const target = plan(id);
    if (!target) return false;
    const expires = target.days ? new Date(Date.now() + target.days * 86_400_000).toISOString() : null;
    return db.prepare("UPDATE users SET plan = ?, plan_expires_at = ?, points = points + ? WHERE id = ? AND role != 'owner'")
      .run(id, expires, target.credits, userId).changes > 0;
  }

  function usedToday(userId, images) {
    return db.prepare(`SELECT COUNT(*) AS n FROM usage_events WHERE user_id = ? AND date = ? AND included = 1
      AND kind ${images ? "=" : "!="} 'image'`).get(userId, today()).n;
  }

  function summary(user) {
    if (user.role === "owner") {
      return {plan:"owner", planName:"Owner", points:user.points, limit:null, remainingToday:null, imagesLeft:null, expiresAt:null};
    }
    const current = plan(user.plan) || plan("free");
    const {textCost, imageCost} = settings();
    return {
      plan:current.id, planName:current.name, points:user.points,
      limit:current.daily_limit,
      remainingToday:Math.max(0, current.daily_limit - usedToday(user.id, false)),
      imagesLeft:Math.max(0, current.daily_images - usedToday(user.id, true)),
      textCost, imageCost, expiresAt:user.plan_expires_at,
    };
  }

  const record = (userId, kind, credits, included) =>
    db.prepare("INSERT INTO usage_events(user_id,date,kind,credits,included) VALUES(?,?,?,?,?)")
      .run(userId, today(), kind, credits, included ? 1 : 0).lastInsertRowid;

  /**
   * Reserves one use before calling the provider: the plan's daily allowance first, then credits.
   * Returns {refund} or null when neither covers it. The owner is never charged.
   */
  function reserve(user, kind) {
    if (user.role === "owner") {
      const id = record(user.id, kind, 0, true);
      return {refund:() => db.prepare("DELETE FROM usage_events WHERE id = ?").run(id)};
    }
    const current = plan(user.plan) || plan("free");
    const image = kind === "image";
    const included = usedToday(user.id, image) < (image ? current.daily_images : current.daily_limit);
    const cost = included ? 0 : settings()[image ? "imageCost" : "textCost"];
    if (!included) {
      if (!cost) return null;
      const paid = db.prepare("UPDATE users SET points = points - ? WHERE id = ? AND points >= ?").run(cost, user.id, cost);
      if (!paid.changes) return null;
    }
    const id = record(user.id, kind, cost, included);
    return {refund:() => {
      if (!db.prepare("DELETE FROM usage_events WHERE id = ?").run(id).changes) return;
      if (cost) db.prepare("UPDATE users SET points = points + ? WHERE id = ?").run(cost, user.id);
    }};
  }

  function stats() {
    const day = today();
    return {
      users:db.prepare("SELECT COUNT(*) AS n FROM users").get().n,
      activeToday:db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM usage_events WHERE date = ?").get(day).n,
      today:db.prepare("SELECT kind, COUNT(*) AS n, SUM(credits) AS credits FROM usage_events WHERE date = ? GROUP BY kind").all(day),
      last30:db.prepare("SELECT kind, COUNT(*) AS n, SUM(credits) AS credits FROM usage_events WHERE date >= date('now','-30 day') GROUP BY kind").all(),
    };
  }

  return {settings, saveSettings, plans, plan, savePlan, assignPlan, reserve, summary, stats};
}

function invalid(message) {
  return Object.assign(new Error(message), {status:400});
}
