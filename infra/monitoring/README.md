# Little Heroes GCP Monitoring & Billing IaC

Versioned Terraform configuration for GCP Cloud Monitoring and Billing Budgets targeting project `little-heroes-quest-8842`.

## What This Provisions

1. **Operator Notification Channels (`channels.tf`)**
   - Independent operator **email** channel (continues delivering alerts even when the home Raspberry Pi is offline).
   - Optional **`NTFY_OPS_TOPIC` webhook** channel (`ntfy_ops_webhook_url`, validated to reject `/little-heroes`).
2. **Uptime Checks & Alert Policies (`uptime.tf`)**
   - App Hosting `GET /api/health/live` (`200` + `"OK"`; Cloud Run answers `/healthz` itself with a 404, so it is not used for the hosted site)
   - App Hosting `GET /api/health/streams` (`200` + `"ok":true`)
   - App Hosting `GET /readyz` (`200` + `"checks"`)
   - Cloudflare Worker `GET /health` (`200` + `"status":"ok"`)
   - AGY Cloud Run (`little-heroes-rex-agy`) `GET /health` (`200` + `"status":"ok"`) and `GET /ready` (`200` + `"status":"ok"`; read-only, no Gemini calls or Firestore writes)
3. **SLOs & Burn-Rate Alerts (`slo.tf`)**
   - App Hosting 28-day Availability SLO (`99.5%` non-5xx requests) with fast (1h) and slow (6h) burn-rate alerts.
   - Log-based distribution metric (`little_heroes_apphosting_request_latency_ms`) extracting `jsonPayload.durationMs` from structured `/api/*` `http_request` logs (excluding `/api/health/*`, Pi relay routes, static assets, and HTTP `101` WebSocket upgrades), labeled by low-cardinality `route_tier` (`fast` or `ai_voice`).
   - App Hosting 28-day **Fast API Latency SLO** (`route_tier="fast"`, default `95%` under `1500ms` via `latency_slo_goal` / `latency_threshold_ms`) with fast (1h) and sustained (6h) burn-rate alerts.
   - App Hosting 28-day **AI & Voice Latency SLO** (`route_tier="ai_voice"`, default `95%` under `15000ms` via `ai_latency_slo_goal` / `ai_latency_threshold_ms`) with dedicated fast (1h) and sustained (6h) burn-rate alerts.
   - AGY Cloud Run (`little-heroes-rex-agy`, `us-central1`) 28-day Availability (`99%`) and Latency (`95%` under `5000ms`) SLOs with burn-rate alerts.
   - Firebase Cloud Functions v2 (`us-central1`) 28-day Availability (`99%`) SLO with burn-rate alerts.
4. **Log-Based Metrics & Alert Policies (`log_alerts.tf`)**
   - Repeated App Hosting server errors (`severity>=ERROR` or `httpRequest.status>=500`, excluding `jsonPayload.event="client_error"`).
   - Separate browser `client_error` counter metric (labeled by bounded `route` and `severity`) and repeated client-error alert policy.
   - Fleet-wide `client_rum` `boot_stall` counter metric and sustained startup-stall spike alert policy.
   - Fleet-wide `client_rum` distribution metrics for `boot_stall_ms`, `LCP`, `INP`, and `CLS` (labeled by bounded `route` only).
   - Repeated AGY Cloud Run (`little-heroes-rex-agy`) server errors (`severity>=ERROR` or `httpRequest.status>=500`).
   - Repeated Firebase Cloud Functions v2 (`us-central1`) errors (`severity>=ERROR` or `httpRequest.status>=500`).
   - Ledger nightly reconciliation drift and mirror errors (replaces manual `gcloud monitoring policies create` of `scripts/ledger/monitoring/ledger-alert-policy.json`).
   - Critical security events & rejection spikes (replaces standalone `scripts/ledger/monitoring/security-alert-policy.json` and wires it to `local.operator_notification_channels`).
5. **GCP Billing Budget (`budget.tf`)**
   - Monthly budget for `little-heroes-quest-8842` with staged `50%`, `80%`, `100%` current-spend alerts and `100%` forecasted-spend alert routed to the operator notification channels.

## Usage

```bash
cd infra/monitoring
cp terraform.tfvars.example terraform.tfvars
# Edit terraform.tfvars with your billing_account_id and operator_email

terraform init
terraform plan
terraform apply
```

## Offline Validation (No GCP Credentials Required)

```bash
cd infra/monitoring
terraform init -backend=false
terraform fmt -check -recursive
terraform validate
terraform test
```
