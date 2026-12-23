variable "project_id" {
  description = "GCP / Firebase project ID for Little Heroes."
  type        = string
  default     = "little-heroes-quest-8842"
}

variable "region" {
  description = "Primary GCP region for App Hosting / Cloud Run."
  type        = string
  default     = "us-east4"
}

variable "billing_account_id" {
  description = "GCP Billing Account ID (format: 012345-6789AB-CDEF01) for the project budget."
  type        = string
}

variable "apphosting_host" {
  description = "Canonical Firebase App Hosting hostname probed by uptime checks."
  type        = string
  default     = "littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app"
}

variable "apphosting_service_name" {
  description = "Cloud Run service name backing Firebase App Hosting for SLO filters."
  type        = string
  default     = "littleheroes-g1"
}

variable "cloudflare_worker_host" {
  description = "Cloudflare Workers AI image proxy hostname probed by uptime checks."
  type        = string
  default     = "little-heroes-free-image-api.recklesswarman.workers.dev"
}

variable "agy_service_host" {
  description = "Canonical Cloud Run hostname for the little-heroes-rex-agy FastAPI microservice."
  type        = string
  default     = "little-heroes-rex-agy-bnocc5pgdq-uc.a.run.app"
}

variable "agy_service_name" {
  description = "Cloud Run service name for the AGY Rex companion microservice."
  type        = string
  default     = "little-heroes-rex-agy"
}

variable "agy_region" {
  description = "GCP region where the AGY Cloud Run microservice is deployed."
  type        = string
  default     = "us-central1"
}

variable "functions_region" {
  description = "GCP region where Firebase Cloud Functions v2 services are deployed."
  type        = string
  default     = "us-central1"
}

variable "operator_email" {
  description = "Operator email address for Cloud Monitoring and Billing Budget alerts (independent of the home Raspberry Pi)."
  type        = string
}

variable "ntfy_ops_webhook_url" {
  description = "Optional HTTPS webhook URL for the dedicated operator ntfy topic (e.g. https://meshlink.tail9d175a.ts.net/little-heroes-ops). Must never be the family little-heroes topic."
  type        = string
  default     = ""

  validation {
    condition     = var.ntfy_ops_webhook_url == "" || (!endswith(trimsuffix(var.ntfy_ops_webhook_url, "/"), "/little-heroes") && startswith(var.ntfy_ops_webhook_url, "https://"))
    error_message = "ntfy_ops_webhook_url must be empty or an https:// URL pointing to a dedicated ops topic (never /little-heroes)."
  }
}

variable "ntfy_ops_webhook_token" {
  description = "Optional bearer auth token for the ntfy ops webhook notification channel."
  type        = string
  default     = ""
  sensitive   = true
}

variable "uptime_check_period" {
  description = "Probe interval for Cloud Monitoring uptime checks."
  type        = string
  default     = "300s"
}

variable "availability_slo_goal" {
  description = "Rolling 28-day availability SLO target for App Hosting (0-1)."
  type        = number
  default     = 0.995
}

variable "latency_slo_goal" {
  description = "Rolling 28-day latency SLO target for fast interactive App Hosting routes (route_tier=\"fast\") below latency_threshold_ms (0-1)."
  type        = number
  default     = 0.95
}

variable "latency_threshold_ms" {
  description = "Upper latency bound in milliseconds for the App Hosting fast interactive API latency SLO (route_tier=\"fast\")."
  type        = number
  default     = 1500
}

variable "ai_latency_slo_goal" {
  description = "Rolling 28-day latency SLO target for synchronous AI and voice App Hosting routes (route_tier=\"ai_voice\") below ai_latency_threshold_ms (0-1)."
  type        = number
  default     = 0.95
}

variable "ai_latency_threshold_ms" {
  description = "Upper latency bound in milliseconds for the App Hosting AI & voice route latency SLO (route_tier=\"ai_voice\")."
  type        = number
  default     = 15000
}

variable "server_error_threshold" {
  description = "Number of App Hosting 5xx/ERROR log entries within 5 minutes that triggers an operator alert."
  type        = number
  default     = 5
}

variable "agy_availability_slo_goal" {
  description = "Rolling 28-day availability SLO target for little-heroes-rex-agy Cloud Run (0-1)."
  type        = number
  default     = 0.99
}

variable "agy_latency_slo_goal" {
  description = "Rolling 28-day latency SLO target for little-heroes-rex-agy requests below agy_latency_threshold_ms (0-1)."
  type        = number
  default     = 0.95
}

variable "agy_latency_threshold_ms" {
  description = "Upper latency bound in milliseconds for the little-heroes-rex-agy latency SLO."
  type        = number
  default     = 5000
}

variable "agy_error_threshold" {
  description = "Number of little-heroes-rex-agy 5xx/ERROR log entries within 5 minutes that triggers an operator alert."
  type        = number
  default     = 5
}

variable "functions_availability_slo_goal" {
  description = "Rolling 28-day availability SLO target for Firebase Cloud Functions v2 in functions_region (0-1)."
  type        = number
  default     = 0.99
}

variable "functions_error_threshold" {
  description = "Number of Firebase Cloud Functions v2 5xx/ERROR log entries within 5 minutes that triggers an operator alert."
  type        = number
  default     = 5
}

variable "client_error_threshold" {
  description = "Number of browser client_error log entries within 5 minutes that triggers an operator alert."
  type        = number
  default     = 10
}

variable "boot_stall_threshold" {
  description = "Number of client_rum boot_stall log entries within 5 minutes that triggers a startup stall alert."
  type        = number
  default     = 5
}

variable "monthly_budget_amount" {
  description = "Monthly GCP billing budget cap in budget_currency."
  type        = number
  default     = 25
}

variable "budget_currency" {
  description = "ISO-4217 currency code for the GCP billing budget."
  type        = string
  default     = "USD"
}

variable "budget_thresholds" {
  description = "Staged current-spend alert thresholds (fractions of monthly_budget_amount, e.g. 50%, 80%, 100%)."
  type        = list(number)
  default     = [0.5, 0.8, 1.0]
}
