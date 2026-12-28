import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import path from "node:path";
import os from "node:os";
import {rmSync} from "node:fs";
import {fileURLToPath} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here,"..");

async function waitForServer(process, url) {
  for (let attempt=0; attempt<40; attempt++) {
    if (process.exitCode !== null) throw new Error(`Server exited with code ${process.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve,50));
  }
  throw new Error("Server did not start");
}

test("health, registration, usage limit, and authentication", async (t) => {
  const port = 18787;
  const databasePath = path.join(os.tmpdir(),`kairoforge-test-${process.pid}-${Date.now()}.sqlite`);
  const server = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      PORT:String(port),
      DATABASE_PATH:databasePath,
      JWT_SECRET:"test-secret-at-least-32-characters-long",
      OWNER_EMAIL:"",
      OWNER_PASSWORD:"",
    },
    stdio:["ignore","ignore","pipe"],
  });
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = new Promise((resolve) => server.once("exit",resolve));
      server.kill("SIGTERM");
      await exited;
    }
    for (const suffix of ["","-shm","-wal"]) rmSync(`${databasePath}${suffix}`,{force:true});
  });
  await waitForServer(server,`http://127.0.0.1:${port}/api/health`);

  const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((response) => response.json());
  assert.equal(health.status,"ok");

  const register = await fetch(`http://127.0.0.1:${port}/api/auth/register`,{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({name:"Test User",email:"test@example.com",password:"Password123!"}),
  });
  assert.equal(register.status,201);
  const session = await register.json();
  assert.ok(session.token);

  const usage = await fetch(`http://127.0.0.1:${port}/api/usage`,{
    headers:{Authorization:`Bearer ${session.token}`},
  }).then((response) => response.json());
  assert.equal(usage.limit,5);
  assert.equal(usage.remainingToday,5);
});
