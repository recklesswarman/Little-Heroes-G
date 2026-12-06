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
- **Rate limit:** 30 requests per 60 seconds per IP via the `RATE_LIMITER` binding in `wrangler.toml`.
- **Guards:** only the four listed models are accepted and prompts are capped at 4000 characters.

An `Origin` header can be forged by non-browser clients, so this limits casual abuse only; the
free Workers AI quota is the real ceiling. For a stronger second layer, add a Cloudflare WAF
rate-limiting rule for this Worker's route in the dashboard.

If you previously deployed a version that used an `API_KEY` secret, remove it after deploying:
```bash
npx wrangler secret delete API_KEY
```

---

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
The response's `model` (or the `X-Image-Model` header) says which one drew it, and `fallbackFrom` lists any model
that failed first. Cloudflare retired SDXL base, SDXL Lightning and DreamShaper on 2026-11-20; a request that still
names one of them is drawn with FLUX. Phoenix is only used when asked for by name: it costs many times more of the
daily free allowance per picture. All models share that allowance (10,000 neurons a day), so when it is used up
(error 4006) every fallback fails too.

## ✏️ Edit, cutout and Phoenix (3D Studio)

`GET /health` lists `features` (`reference-images`, `edit`, `cutout`, `phoenix`). The app hides the
"Change it" and "Remove background" buttons when the Worker does not list them, so an older Worker keeps working.

- **Edit** (`POST /` with `mode: "edit"`, `image` = PNG/JPEG/WebP data URI up to 2 MB, `prompt` = what to change,
  optional `quality: "high"`): FLUX.2 klein 9B first (high quality), then klein 4B. There is no text-only fallback;
  if both fail the Worker answers 502 with `attempts`.
- **Cutout** (`cutout: true` on any request, or `POST /cutout { image }`): removes the background through the
  Cloudflare Images binding (`segment=foreground`, 512 px WebP). If it fails the original picture comes back with `cutout: false`.
  Needs `[images] binding = "IMAGES"` in `wrangler.toml` (already added); redeploy with `npx wrangler deploy`.
- **Phoenix** (`model: "@cf/leonardo/phoenix-1.0"`): best for pictures that contain words.

Tests: `node scratch/verify_worker_contract.mjs`.

## 📖 Story character sheets (no redeploy needed)

Each kid gets one "story look" picture: their hero and companion side by side, drawn once with an ordinary
text request (FLUX.1 schnell) and kept on the device (`src/services/characterSheetService.js`). Every bedtime
picture then sends it in `referenceImages` (with the story's first picture from chapter 2 on, 2 at most), so
FLUX.2 klein keeps the same face, hair and outfit in every story. That is about one extra picture per kid, and
another only when the avatar or companion changes or a parent taps "Draw it again" on the Profile.
