import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import path from "node:path";
import os from "node:os";
import {rmSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {languageCommand, developerAnswer, DEVELOPER_ANSWER_AR, DEVELOPER_ANSWER_EN} from "../server/assistant.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here,"..");
const endpoint = (port,path) => `http://127.0.0.1:${port}${path}`;

async function waitForServer(process, url) {
  for (let attempt=0; attempt<300; attempt++) {
    if (process.exitCode !== null) throw new Error(`Server exited with code ${process.exitCode}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve,50));
  }
  throw new Error("Server did not start");
}

async function jsonRequest(port,path,{method="GET",token,body,form}={}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (form) body = form;
  const response = await fetch(endpoint(port,path),{
    method,
    headers,
    body:body === undefined ? undefined : form || JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  return {response,data};
}

test("API auth, authorization, AI routes, account persistence and admin actions", async (t) => {
  const port = 18787;
  const databasePath = path.join(os.tmpdir(),`zyvora-test-${process.pid}-${Date.now()}.sqlite`);
  const server = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      NODE_OPTIONS:`--import=${path.join(root,"test-support/mock-providers.js")}`,
      PORT:String(port),
      DATABASE_PATH:databasePath,
      JWT_SECRET:"test-secret-at-least-32-characters-long",
      OWNER_EMAIL:"owner@example.com",
      OWNER_PASSWORD:"OwnerPassword123!",
      GEMINI_API_KEY:"test-gemini-key",
      OPENAI_API_KEY:"test-openai-key",
      ENABLE_VIDEO:"true",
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
  await waitForServer(server,endpoint(port,"/api/health"));

  const health = await fetch(endpoint(port,"/api/health")).then((response) => response.json());
  assert.deepEqual(health,{status:"ok",database:"ok",geminiConfigured:true,openAiConfigured:true,imageConfigured:true});
  const config = (await jsonRequest(port,"/api/config")).data;
  assert.deepEqual(config.plans.map((plan) => plan.id),["free","pro"]);

  const ownerLogin = await jsonRequest(port,"/api/auth/login",{
    method:"POST",body:{email:"owner@example.com",password:"OwnerPassword123!"},
  });
  assert.equal(ownerLogin.response.status,200);
  const ownerToken = ownerLogin.data.token;
  assert.equal(ownerLogin.data.user.name,"Mustafa Developer");

  const registered = await jsonRequest(port,"/api/auth/register",{
    method:"POST",body:{name:"Test User",email:"test@example.com",password:"Password123!"},
  });
  assert.equal(registered.response.status,201);
  const userToken = registered.data.token;
  assert.equal(registered.data.user.role,"user");
  assert.equal((await jsonRequest(port,"/api/auth/register",{
    method:"POST",body:{name:"Test User",email:"test@example.com",password:"Password123!"},
  })).response.status,409);
  assert.equal((await jsonRequest(port,"/api/auth/login",{
    method:"POST",body:{email:"test@example.com",password:"wrong"},
  })).response.status,401);
  assert.equal((await jsonRequest(port,"/api/me",{token:userToken})).data.email,"test@example.com");
  assert.equal((await jsonRequest(port,"/api/admin/users",{token:userToken})).response.status,403);
  assert.equal((await jsonRequest(port,"/api/admin/users",{token:ownerToken})).response.status,200);
  assert.equal((await jsonRequest(port,"/api/admin/users",{token:"invalid"})).response.status,401);

  const failedProvider = await jsonRequest(port,"/api/chat",{
    method:"POST",token:userToken,body:{prompt:"simulate provider failure"},
  });
  assert.equal(failedProvider.response.status,502);
  let usage = await jsonRequest(port,"/api/usage",{token:userToken});
  assert.equal(usage.data.remainingToday,5,"failed upstream request must release its reserved free use");

  const chat = await jsonRequest(port,"/api/chat",{
    method:"POST",token:userToken,body:{prompt:"Hello",mode:"chat"},
  });
  assert.equal(chat.response.status,200);
  assert.equal(chat.data.text,"Mock Gemini analysis result");
  const history = await jsonRequest(port,`/api/conversations/${chat.data.conversationId}`,{token:userToken});
  assert.deepEqual(history.data.map((message) => message.role),["user","assistant"]);
  assert.equal((await jsonRequest(port,`/api/conversations/${chat.data.conversationId}`,{token:ownerToken})).response.status,404);

  const file = new FormData();
  file.append("file",new Blob(["%PDF-1.4 test"],{type:"application/pdf"}),"test.pdf");
  file.append("prompt","Summarize this document");
  const analysis = await jsonRequest(port,"/api/analyze",{method:"POST",token:userToken,form:file});
  assert.equal(analysis.response.status,200);
  assert.equal(analysis.data.text,"Mock Gemini analysis result");
  const unsupported = new FormData();
  unsupported.append("file",new Blob(["document"],{type:"application/msword"}),"test.doc");
  assert.equal((await jsonRequest(port,"/api/analyze",{method:"POST",token:userToken,form:unsupported})).response.status,415);

  const image = await jsonRequest(port,"/api/image",{
    method:"POST",token:userToken,body:{prompt:"A purple mountain"},
  });
  assert.equal(image.response.status,200);
  assert.match(image.data.imageUrl,/generated\.png$/);

  const video = await jsonRequest(port,"/api/video",{
    method:"POST",token:userToken,body:{prompt:"A purple comet"},
  });
  assert.equal(video.response.status,202);
  assert.equal(video.data.jobId,"video-test-1");
  assert.equal((await jsonRequest(port,"/api/video/video-test-1",{token:ownerToken})).response.status,404);
  const videoStatus = await jsonRequest(port,"/api/video/video-test-1",{token:userToken});
  assert.equal(videoStatus.data.status,"completed");
  const videoContent = await fetch(endpoint(port,"/api/video/video-test-1/content"),{
    headers:{Authorization:`Bearer ${userToken}`},
  });
  assert.equal(videoContent.status,200);
  assert.equal(videoContent.headers.get("content-type"),"video/mp4");
  assert.equal((await fetch(endpoint(port,"/api/video/video-test-1/content"),{
    headers:{Authorization:`Bearer ${ownerToken}`},
  })).status,404);

  const voice = await jsonRequest(port,"/api/voice/session",{method:"POST",token:userToken,body:{}});
  assert.equal(voice.response.status,200);
  assert.equal(voice.data.clientSecret,"ephemeral-test-secret");
  assert.equal(JSON.stringify(voice.data).includes("test-openai-key"),false);

  const topup = await jsonRequest(port,"/api/topups",{
    method:"POST",token:userToken,body:{amount:50,reference:"receipt-ref"},
  });
  assert.equal(topup.response.status,201);
  assert.equal((await jsonRequest(port,"/api/admin/topups",{token:userToken})).response.status,403);
  const approved = await jsonRequest(port,`/api/admin/topups/${topup.data.id}/approve`,{
    method:"POST",token:ownerToken,body:{},
  });
  assert.equal(approved.response.status,200);
  assert.equal((await jsonRequest(port,`/api/admin/topups/${topup.data.id}/approve`,{
    method:"POST",token:ownerToken,body:{},
  })).response.status,409);
  assert.equal((await jsonRequest(port,"/api/topups",{token:userToken})).data[0].status,"approved");

  const gift = await jsonRequest(port,"/api/admin/gifts",{
    method:"POST",token:ownerToken,body:{code:"TEST-GIFT",points:25,plan:"pro"},
  });
  assert.equal(gift.response.status,201);
  assert.equal((await jsonRequest(port,"/api/admin/gifts",{
    method:"POST",token:ownerToken,body:{code:"OWNER-GIFT",points:0,plan:"owner"},
  })).response.status,400);
  const redemption = await jsonRequest(port,"/api/gifts/redeem",{
    method:"POST",token:userToken,body:{code:"TEST-GIFT"},
  });
  assert.equal(redemption.response.status,200);
  assert.equal((await jsonRequest(port,"/api/gifts/redeem",{
    method:"POST",token:userToken,body:{code:"TEST-GIFT"},
  })).response.status,404);
  usage = await jsonRequest(port,"/api/usage",{token:userToken});
  assert.equal(usage.data.plan,"pro");
  assert.equal(usage.data.points,575); // 50 top-up + 25 gift + 500 with the pro plan

  const quotaUser = await jsonRequest(port,"/api/auth/register",{
    method:"POST",body:{name:"Quota User",email:"quota@example.com",password:"Password123!"},
  });
  for (let index=0; index<5; index++) {
    const response = await jsonRequest(port,"/api/chat",{
      method:"POST",token:quotaUser.data.token,body:{prompt:`Question ${index + 1}`},
    });
    assert.equal(response.response.status,200);
  }
  assert.equal((await jsonRequest(port,"/api/chat",{
    method:"POST",token:quotaUser.data.token,body:{prompt:"One too many"},
  })).response.status,429);
  assert.equal((await jsonRequest(port,"/api/usage",{token:quotaUser.data.token})).data.remainingToday,0);

  assert.equal((await jsonRequest(port,"/api/admin/audit",{token:ownerToken})).response.status,200);

  // Owner controls: plans, credits, feature switches, disabling accounts
  const admin = (path,body,token=ownerToken) => jsonRequest(port,path,{method:"POST",token,body});
  assert.equal((await admin("/api/admin/settings",{features:{chat:false}},userToken)).response.status,403);
  assert.equal((await admin("/api/admin/plans",{id:"owner"})).response.status,400);
  assert.equal((await admin("/api/admin/plans",{id:"free",daily_limit:5})).data.daily_limit,5);
  const credit = await jsonRequest(port,"/api/auth/register",{method:"POST",body:{name:"Credit User",email:"credit@example.com",password:"Password123!"}});
  const creditId = credit.data.user.id;
  const creditChat = () => jsonRequest(port,"/api/chat",{method:"POST",token:credit.data.token,body:{prompt:"hi"}});
  for (let index=0; index<5; index++) assert.equal((await creditChat()).response.status,200);
  assert.equal((await creditChat()).response.status,429);
  await admin(`/api/admin/users/${creditId}/points`,{points:1});
  assert.equal((await creditChat()).response.status,200,"a credit buys one more request");
  assert.equal((await creditChat()).response.status,429);
  await admin("/api/admin/settings",{features:{chat:false}});
  assert.equal((await creditChat()).response.status,403);
  await admin("/api/admin/settings",{features:{chat:true}});
  await admin(`/api/admin/users/${creditId}/disabled`,{disabled:true});
  assert.equal((await creditChat()).response.status,403);
  const overview = (await jsonRequest(port,"/api/admin/overview",{token:ownerToken})).data;
  assert.equal(overview.stats.users,4);

  // Private mode stores nothing; changing the password ends old sessions
  const before = (await jsonRequest(port,"/api/conversations",{token:userToken})).data.length;
  const hidden = await jsonRequest(port,"/api/chat",{method:"POST",token:userToken,body:{prompt:"secret",private:true}});
  assert.equal(hidden.data.conversationId,null);
  assert.equal((await jsonRequest(port,"/api/conversations",{token:userToken})).data.length,before);
  const changed = await admin("/api/me/password",{current:"Password123!",password:"NewPassword456!"},userToken);
  assert.equal(changed.response.status,200);
  assert.equal((await jsonRequest(port,"/api/me",{token:userToken})).response.status,401);
  assert.equal((await jsonRequest(port,"/api/me",{token:changed.data.token})).response.status,200);

  // Assistant actions
  const ask = (prompt) => jsonRequest(port,"/api/chat",{method:"POST",token:ownerToken,body:{prompt}});
  assert.equal((await ask("منو طورك؟")).data.text,DEVELOPER_ANSWER_AR);
  assert.deepEqual((await ask("تكلم بالإنجليزية")).data.preferences,{language:"en"});
  assert.equal((await ask("make me a file")).data.file.name,".._a b.md");

  const docx = new FormData();
  docx.append("file",new Blob(["not a zip"]),"broken.docx");
  assert.equal((await jsonRequest(port,"/api/analyze",{method:"POST",token:ownerToken,form:docx})).response.status,415);

  // Voice
  const speech = new FormData();
  speech.append("file",new Blob(["RIFF"],{type:"audio/wav"}),"speech.wav");
  assert.equal((await jsonRequest(port,"/api/voice/transcribe",{method:"POST",token:ownerToken,form:speech})).data.text,"مرحبا");
  assert.equal((await jsonRequest(port,"/api/voice/transcribe",{method:"POST",form:speech})).response.status,401);
  const speak = (text) => fetch(endpoint(port,"/api/voice/speak"),{method:"POST",
    headers:{Authorization:`Bearer ${ownerToken}`,"Content-Type":"application/json"},body:JSON.stringify({text,voice:"female"})});
  for (const text of ["hello","quota please"]) { // the second one falls back to the next voice model
    const audio = await speak(text);
    assert.equal(audio.status,200);
    assert.equal(Buffer.from(await audio.arrayBuffer()).toString("latin1",0,4),"RIFF");
  }
  assert.equal((await speak("")).status,400);
});

test("language commands and developer identity", () => {
  assert.equal(languageCommand("احچي بالبصراوي").language,"ar-IQ-basra");
  assert.equal(languageCommand("تكلم باللهجة العراقية").language,"ar-IQ");
  assert.equal(languageCommand("ارجع للعربية").language,"ar");
  assert.equal(languageCommand("تكلم عن تاريخ العراق"),null);
  assert.equal(developerAnswer("who made you?","en"),DEVELOPER_ANSWER_EN);
  assert.equal(developerAnswer("who made the first computer?","en"),null);
});

test("production server refuses a weak JWT_SECRET", async () => {
  const result = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      NODE_ENV:"production",
      JWT_SECRET:"short",
      DATABASE_PATH:path.join(os.tmpdir(),`zyvora-prod-test-${process.pid}.sqlite`),
    },
    stdio:["ignore","ignore","pipe"],
  });
  const exitCode = await new Promise((resolve) => result.once("exit",resolve));
  assert.equal(exitCode,1);
});
