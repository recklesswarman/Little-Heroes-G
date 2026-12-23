output "operator_notification_channels" {
  description = "Cloud Monitoring notification channel resource names receiving operator alerts."
  value       = local.operator_notification_channels
}

output "uptime_check_ids" {
  description = "Cloud Monitoring uptime check IDs for App Hosting, Cloudflare Worker, and AGY Cloud Run."
  value = {
    apphosting_healthz        = google_monitoring_uptime_check_config.apphosting_healthz.uptime_check_id
    apphosting_streams_health = google_monitoring_uptime_check_config.apphosting_streams_health.uptime_check_id
    apphosting_readyz         = google_monitoring_uptime_check_config.apphosting_readyz.uptime_check_id
    cloudflare_worker_health  = google_monitoring_uptime_check_config.cloudflare_worker_health.uptime_check_id
    agy_health                = google_monitoring_uptime_check_config.agy_health.uptime_check_id
    agy_ready                 = google_monitoring_uptime_check_config.agy_ready.uptime_check_id
  }
}

output "slo_ids" {
  description = "Cloud Monitoring SLO resource IDs for App Hosting, AGY Cloud Run, and Cloud Functions v2."
  value = {
    availability                 = google_monitoring_slo.apphosting_availability.id
    latency                      = google_monitoring_slo.apphosting_latency.id
    ai_latency                   = google_monitoring_slo.apphosting_ai_latency.id
    agy_availability             = google_monitoring_slo.agy_availability.id
    agy_latency                  = google_monitoring_slo.agy_latency.id
    cloud_functions_availability = google_monitoring_slo.cloud_functions_availability.id
  }
}

output "request_latency_metric_name" {
  description = "Cloud Logging distribution metric name backing the tiered App Hosting latency SLOs."
  value       = google_logging_metric.apphosting_request_latency.name
}

output "billing_budget_id" {
  description = "GCP Billing Budget resource ID for the project."
  value       = google_billing_budget.project_budget.id
}
