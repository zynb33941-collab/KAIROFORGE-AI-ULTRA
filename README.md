# KAIROFORGE AI ULTRA

**TITAN EXCLUSIVE EDITION** — تطوير مصطفى المطور — Mustafa Developer.

One screen, Arabic-first (RTL) AI assistant: chat, turn-based voice conversation (microphone → text → reply → spoken reply), language and voice commands, file/PDF/image/Word analysis, image generation, file creation, copy/save/share, plus accounts, usage limits, gifts, top-ups and the owner panel. Video is switched off in this edition (`ENABLE_VIDEO=true` restores the server routes). See `TEST_REPORT.md` for what was tested.

## Technology

- Web: Vite, JavaScript, responsive RTL/LTR CSS
- API: Node.js, Express
- Database: SQLite
- Authentication: JWT and bcrypt
- AI: Gemini and OpenAI providers
- Android: Capacitor

## Configuration

Copy `.env.example` to `.env`. Never commit API keys or secrets.

Required for core chat:

- `GEMINI_API_KEY` — Google Gemini API key
- or `OPENAI_API_KEY` — OpenAI fallback/chat key

With `GEMINI_API_KEY` alone, chat, files, speech recognition and spoken replies work. Image generation needs billing enabled on that key (the free tier has no image quota), or an `OPENAI_API_KEY`. The free tier allows only about 10 spoken replies per day per voice model (three models are tried in turn), so enable billing for real use.

- `GEMINI_MODEL` — default `gemini-3.8-flash`, with automatic fallback
- `GEMINI_STT_MODEL` — default `gemini-transcribe-1`
- `GEMINI_TTS_MODEL` — default `gemini-3.8-flash-tts`
- `GEMINI_IMAGE_MODEL` — default `gemini-nano-banana-2.1`
- `OPENAI_API_KEY`, `OPENAI_TEXT_MODEL`, `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_IMAGE_MODEL` — used only when there is no Gemini key (and as the image fallback)

Server:

- `PORT` — API port, default `8787`
- `JWT_SECRET` — required in production; use a random secret of at least 32 characters
- `DATABASE_PATH` — SQLite database path
- `APP_ORIGIN` — comma-separated, exact allowed origins for CORS; required in production. Include the deployed web origin and any Capacitor WebView origins used by the app.
- `VITE_API_URL` / `PUBLIC_API_URL` — public API URL used by web and Android clients
- `OWNER_EMAIL` and `OWNER_PASSWORD` — initial private owner account

## Run

```bash
npm install
cp .env.example .env
npm run dev
```

Web: `http://localhost:5173`
API: `http://localhost:8787`

Production:

```bash
npm run build
npm start
```

Serve the API over HTTPS in production. Set `JWT_SECRET` to a random value of at least 32 characters, `APP_ORIGIN` to the exact comma-separated web and Capacitor origins, and `VITE_API_URL` to the public HTTPS API URL before building.

## Android

The repository includes a synced Capacitor Android project. Set `VITE_API_URL` to the production HTTPS API URL, then:

```bash
npm run android:sync
npm run android:build
```

The debug APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`.

### GitHub Actions APK

The **Android APK** workflow runs for pushes and pull requests targeting `main`, and can also be started manually from the repository's **Actions** tab. After a successful run, open the run's **Artifacts** section and download `kairoforge-ai-ultra-debug-apk`; extract the downloaded ZIP to get `app-debug.apk`.

For the installed app to reach your backend, add a repository Actions variable named `PUBLIC_API_URL` with the HTTPS base URL of your deployed API (for example, `https://api.example.com`). This is a URL, not a secret. The workflow passes it to the production web build as `VITE_API_URL`. API provider keys stay on the server and are not needed by this workflow.

Android requires the `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, and `INTERNET` permissions. Without `VITE_API_URL` the installed app talks to `https://kairoforge-ai-ultra-titan-production.up.railway.app`; that server must run this version of the code.

### Release APK

A release build must be signed with the app's existing key (none is stored in this repository):

```bash
export KEYSTORE_FILE=/path/to/key.jks KEYSTORE_PASSWORD=... KEY_ALIAS=... KEY_PASSWORD=...
npm run android:sync && cd android && ./gradlew assembleRelease
```

The server keeps its data in SQLite: attach a volume at the directory of `DATABASE_PATH`, or accounts and history are lost on every redeploy.

## API behavior

- Free users receive a server-enforced limit of 5 AI uses per UTC day.
- API keys remain in server environment variables and are never returned to clients.
- Unconfigured providers return an explicit `503` configuration message.
- Accounts, conversations, messages, usage, gifts, top-up requests, and audit logs persist in SQLite.
- Owner-only endpoints begin at `/api/admin`.

## Owner configuration

Set `OWNER_EMAIL` and `OWNER_PASSWORD` before the first server start. The configured account is synchronized to the owner role and configured password on startup.

The owner support Telegram handle from the product brief is `@V6v5V`.
