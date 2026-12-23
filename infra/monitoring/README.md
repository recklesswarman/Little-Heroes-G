# Little Heroes GCP Monitoring & Billing IaC

Versioned Terraform configuration for GCP Cloud Monitoring and Billing Budgets targeting project `little-heroes-quest-8842`.

## What This Provisions

1. **Operator Notification Channels (`channels.tf`)**
   - Independent operator **email** channel (continues delivering alerts even when the home Raspberry Pi is offline).
   - Optional **`NTFY_OPS_TOPIC` webhook** channel (`ntfy_ops_webhook_url`, validated to reject `/little-heroes`).
2. **Uptime Checks & Alert Policies (`uptime.tf`)**
   - App Hosting `GET /api/health/live` (`200` + `"OK"`; Cloud Run answers `/healthz` itself with a 404, so it is not used for the hosted site)
   - App Hosting `GET /api/health/streams` (`200` + `"ok":true`)
   - Cloudflare Worker `GET /health` (`200` + `"status":"ok"`)
3. **App Hosting SLOs & Burn-Rate Alerts (`slo.tf`)**
   - 28-day Availability SLO (`99.5%` non-5xx requests) with fast (1h) and slow (6h) burn-rate alerts.
   - 28-day Latency SLO (`95%` under `1500ms`) with burn-rate alerts.
4. **Log-Based Metrics & Alert Policies (`log_alerts.tf`)**
   - Repeated App Hosting server errors (`severity>=ERROR` or `httpRequest.status>=500`, excluding `jsonPayload.event="client_error"`).
   - Separate browser `client_error` counter metric (labeled by bounded `route` and `severity`) and repeated client-error alert policy.
   - Fleet-wide `client_rum` `boot_stall` counter metric and sustained startup-stall spike alert policy.
   - Fleet-wide `client_rum` distribution metrics for `boot_stall_ms`, `LCP`, `INP`, and `CLS` (labeled by bounded `route` only).
   - Ledger nightly reconciliation drift and mirror errors (replaces manual `gcloud monitoring policies create` of `scripts/ledger/monitoring/ledger-alert-policy.json`).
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
