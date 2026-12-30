# 🎨 Little Heroes Free AI Image Generation Worker

Free AI image generation backend for Little Hero Adventures Bedtime Storybook illustrations, powered by **Cloudflare Workers AI** (100,000 free calls/day).

---

## 🚀 Deployment Options

### Option A: One-Command CLI Deployment (Wrangler)
If you have your **Cloudflare Account ID** and **Cloudflare API Token**:

1. Set your environment variables (or paste in terminal):
```powershell
$env:CLOUDFLARE_ACCOUNT_ID="your_cloudflare_account_id"
$env:CLOUDFLARE_API_TOKEN="your_cloudflare_api_token"
```

2. Run the deployment:
```bash
cd cloudflare-worker
npx wrangler deploy
```

3. Note your live URL:
```
https://little-heroes-free-image-api.<your-subdomain>.workers.dev
```

---

### Option B: Cloudflare Dashboard (Browser)
1. Go to [Cloudflare Dashboard](https://dash.cloudflare.com/) > **Workers & Pages** > **Create application** > **Create Worker**.
2. Name it `little-heroes-free-image-api` and click **Deploy**.
3. Click **Edit code**, paste the contents of `worker.js`, and click **Deploy**.
4. Go to **Settings** > **Variables and Secrets**:
   - Under **Workers AI**, click **Add binding**:
     - Variable name: `AI`
     - Service: `Workers AI`
   - (Optional) Add a **Rate limiting** binding named `RATE_LIMITER` (30 requests / 60 s).
   - (Optional) Add a text variable `ALLOWED_ORIGINS` to override the default allowed origins.
5. Click **Save and Deploy**.

---

## 🔒 Access Control (no API key)

This Worker deliberately has **no shared API key**. The browser calls it directly, so any key
would be public. Instead:

- **Origin allow-list:** POST requests must carry an `Origin` header that exactly matches one of
  `ALLOWED_ORIGINS` (comma-separated). The default list is in `worker.js`
  (`DEFAULT_ALLOWED_ORIGINS`: GitHub Pages, Firebase Hosting, App Hosting, `localhost:3000`).
  CORS is only granted to those origins (never `*`).
- **Daily cap:** 500 pictures per UTC day (`DAILY_SPEND_CAP`), booked before a model runs. Phoenix counts as 24 pictures
  and klein 9B as 14, because they cost that much more. After that the Worker answers 429 until midnight UTC. On the
  Workers Paid plan this keeps a day under about $0.75 above the free allowance (a klein 4B picture
  with two reference pictures is the dearest, at up to 147 units).
- **Rate limit:** 30 requests per 60 seconds per IP via the `RATE_LIMITER` binding in `wrangler.toml`.
- **Guards:** only the four listed models are accepted and prompts are capped at 4000 characters.

An `Origin` header can be forged by non-browser clients, so this limits casual abuse only; the
real ceiling is the daily cap above, and on the Workers Free plan also the free Workers AI quota. For a stronger second layer, add a Cloudflare WAF
rate-limiting rule for this Worker's route in the dashboard.

If you previously deployed a version that used an `API_KEY` secret, remove it after deploying:
```bash
npx wrangler secret delete API_KEY
```

---

## ✍️ Text for our own servers (`POST /text`)
Runs `@cf/google/gemma-4-26b-a4b-it` with thinking off. It is not for browsers: no CORS, and every call needs
`Authorization: Bearer <TEXT_API_SECRET>`.

- **Set the secret:** `npx wrangler secret put TEXT_API_SECRET` in this folder (or the dashboard, Variables and Secrets).
  The servers that call the route need the same value under the same name. Never commit it. Without it: `503`.
- **Body:** `messages` (roles `system`, `user`, `assistant`, `tool`; text, or pictures as base64 data URIs), and
  optionally `tools`, `temperature`, `max_completion_tokens` (800, at most 5000), `response_format: {"type":"json_object"}`.
- **Answer:** `{ "result": <the model's answer, with usage> }`.
- **Daily stop:** 45,000 neurons per UTC day (about $0.50), apart from the pictures' cap, then `429`. The most a call can
  cost is booked before it runs and corrected from `usage.neurons` after.

## 🧪 Testing Your Worker

```bash
curl -X POST https://<your-worker-url>/ \
  -H "Origin: https://little-heroes-quest-8842.web.app" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "A cute toddler hero in space pajamas reading a glowing star book beside a baby green T-Rex, 3D Pixar style"}' \
  --output test.jpg
```

Requests without an allowed `Origin` header return `403`.

## 🔁 Models and fallbacks

A picture request tries FLUX.1 schnell first, then FLUX.2 klein 4B and klein 9B drawing from the prompt alone.
A request that names a model (`model`) tries that one first, then the rest of the chain.
The response's `model` (or the `X-Image-Model` header) says which one drew it, and `fallbackFrom` lists any model
that failed first. Unsupported model IDs return HTTP `400`. Phoenix is only used when asked for by name: it costs
many times more of the daily free allowance per picture. All models share that allowance (10,000 neurons a day), so
when it is used up (error 4006) every fallback fails too.

Measured cost per picture: klein 4B about 108 neurons (about 92 pictures a day if nothing else is drawn), schnell
about 250 (about 40), klein 9B about 1,364 (about 7). Use klein 4B or schnell for batches; keep klein 9B for one-offs.

## 🔍 Pull request previews

Cloudflare Workers Builds deploys a preview of each pull request with `npx wrangler preview`. The empty `[previews]`
block in `wrangler.toml` is required for that. Previews get no bindings, so `/health` answers `503` "degraded" and
picture requests return an error. That is deliberate: preview URLs are public, and drawing there would spend the daily
allowance story pictures share.

## ✏️ Edit, cutout and Phoenix (3D Studio)

`GET /health` lists `features` (`reference-images`, `edit`, `item`, `cutout`, `phoenix`, `no-fallback`). The app hides the
"Change it" and "Remove background" buttons when the Worker does not list them, so an older Worker keeps working.

- **Edit** (`POST /` with `mode: "edit"`, `image` = PNG/JPEG/WebP data URI up to 2 MB, `prompt` = what to change,
  optional `quality: "high"`): FLUX.2 klein 9B first (high quality), then klein 4B. There is no text-only fallback;
  if both fail the Worker answers 502 with `attempts`.
- **Item** (`POST /` with `mode: "item"`, `referenceImages` = 1 to 4 approved pictures under 512 x 512, `prompt` sent as it
  is): FLUX.2 klein 4B draws a new square picture in their style. No fallback, because no other model sees the style.
- **Cutout** (`cutout: true` on any request, or `POST /cutout { image }`): removes the background through the
  Cloudflare Images binding (`segment=foreground`, 512 px WebP). If it fails the original picture comes back with `cutout: false`.
  Needs `[images] binding = "IMAGES"` in `wrangler.toml` (already added); redeploy with `npx wrangler deploy`.
- **No fallback** (`fallback: false`): only the requested model draws, square when klein gets no reference picture. The reward studio
  uses it, so its pictures only ever come from klein 4B.
- **Phoenix** (`model: "@cf/leonardo/phoenix-1.0"`): best for pictures that contain words.

Tests: `node scratch/verify_worker_contract.mjs`.

## 📖 Story character sheets (no redeploy needed)

Each kid gets one "story look" picture: their hero and companion side by side, drawn once with an ordinary
text request (FLUX.1 schnell) and kept on the device (`src/services/characterSheetService.js`). Every bedtime
picture then sends it in `referenceImages` (with the story's first picture from chapter 2 on, 2 at most), so
FLUX.2 klein keeps the same face, hair and outfit in every story. That is about one extra picture per kid, and
another only when the avatar or companion changes or a parent taps "Draw it again" on the Profile.

---

## 🚨 Operator Alerting & Cloudflare Notifications

All Worker operational warnings route **only to the operator channel** (`NTFY_OPS_TOPIC` or operator email) and never to the parent-facing `little-heroes` family topic.

### 1. Daily Image Quota Burn Warnings (70% / 90%)

`dispatchWorkerQuotaAlert` fires when the Durable Object daily counter crosses 70% or 90% of the daily allowance (with a 6-hour cooldown per threshold):

- **Preferred (via App Hosting `/api/notify`, with server-side ops deduplication):**
  ```bash
  npx wrangler secret put ALERT_API_URL
  # Value: https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/api/notify
  npx wrangler secret put ALERT_API_TOKEN
  # Value: the same random string (16+ chars) set as NTFY_OPS_INGEST_TOKEN on the App Hosting server.
  # /api/notify rejects unauthenticated callers; that token may publish ops alerts only.
  # If the call is rejected or fails, the Worker falls back to the direct ntfy ops settings below.
  ```
- **Direct ntfy ops fallback (when `ALERT_API_URL` is unset):**
  ```bash
  npx wrangler secret put NTFY_URL          # e.g. https://meshlink.tail9d175a.ts.net
  npx wrangler secret put NTFY_OPS_TOPIC    # e.g. little-heroes-ops (never "little-heroes")
  npx wrangler secret put NTFY_OPS_TOKEN    # publish-only token for NTFY_OPS_TOPIC
  ```

### 2. Cloudflare Worker 5xx Spike & Error Notifications

Configure a Cloudflare Notification policy in **Cloudflare Dashboard → Notifications → Add**:

1. **Webhook destination (optional, alongside operator email):**
   - Create a Generic Webhook pointing at your operator ntfy topic (`https://<ntfy-host>/little-heroes-ops`) with the `NTFY_OPS_TOKEN` bearer secret, **and** keep an independent operator email recipient so alerts still arrive if the home Raspberry Pi is offline.
2. **Workers Error Rate / 5xx Spike alert:**
   - Select **Workers → Script errors / 5xx status rate** for `little-heroes-free-image-api`.
   - Trigger when 5xx responses or unhandled exceptions spike (for example, `>= 5` errors in 5 minutes) and route exclusively to the operator email + `NTFY_OPS_TOPIC` webhook.
3. **External uptime check:**
   - GCP Cloud Monitoring probes `GET /health` via Terraform IaC in `infra/monitoring/uptime.tf`, alerting the operator email and optional `NTFY_OPS_TOPIC` webhook if the Worker returns non-200 or `status != "ok"`.
