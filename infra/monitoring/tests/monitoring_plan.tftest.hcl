mock_provider "google" {
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
}

variables {
  project_id             = "little-heroes-quest-8842"
  billing_account_id     = "012345-6789AB-CDEF01"
  operator_email         = "ops@example.com"
  ntfy_ops_webhook_url   = "https://meshlink.tail9d175a.ts.net/little-heroes-ops"
  ntfy_ops_webhook_token = "tk_ops_test"
}

run "plan_full_monitoring_and_budget_stack" {
  command = plan

  assert {
    condition     = google_monitoring_notification_channel.operator_email.type == "email"
    error_message = "Operator email notification channel must be configured independently of the Pi."
  }

  assert {
    condition     = length(google_monitoring_notification_channel.ntfy_ops_webhook) == 1
    error_message = "Optional ntfy ops webhook channel should be planned when ntfy_ops_webhook_url is set."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.apphosting_healthz.http_check[0].path == "/api/health/live"
    error_message = "App Hosting liveness uptime check must probe /api/health/live (Cloud Run intercepts /healthz)."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.apphosting_streams_health.http_check[0].path == "/api/health/streams"
    error_message = "App Hosting streams uptime check must probe /api/health/streams."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.apphosting_readyz.http_check[0].path == "/readyz"
    error_message = "App Hosting readiness uptime check must probe /readyz."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.cloudflare_worker_health.http_check[0].path == "/health"
    error_message = "Cloudflare Worker uptime check must probe /health."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.agy_health.http_check[0].path == "/health" && google_monitoring_uptime_check_config.agy_health.monitored_resource[0].labels["host"] == "little-heroes-rex-agy-bnocc5pgdq-uc.a.run.app"
    error_message = "AGY liveness uptime check must probe /health on little-heroes-rex-agy."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.agy_ready.http_check[0].path == "/ready" && google_monitoring_uptime_check_config.agy_ready.monitored_resource[0].labels["host"] == "little-heroes-rex-agy-bnocc5pgdq-uc.a.run.app"
    error_message = "AGY readiness uptime check must probe /ready on little-heroes-rex-agy."
  }

  assert {
    condition     = length(google_monitoring_alert_policy.uptime_check_failed) == 6
    error_message = "All 6 uptime checks must have corresponding operator alert policies."
  }

  assert {
    condition     = google_monitoring_slo.apphosting_availability.goal == 0.995
    error_message = "App Hosting availability SLO must default to 99.5%."
  }

  assert {
    condition     = google_logging_metric.apphosting_request_latency.name == "little_heroes_apphosting_request_latency_ms"
    error_message = "Log-based distribution metric for App Hosting request latency must be planned."
  }

  assert {
    condition     = google_logging_metric.apphosting_request_latency.metric_descriptor[0].value_type == "DISTRIBUTION"
    error_message = "App Hosting request latency logging metric must be a DISTRIBUTION metric."
  }

  assert {
    condition     = google_logging_metric.apphosting_request_latency.value_extractor == "EXTRACT(jsonPayload.durationMs)"
    error_message = "App Hosting request latency logging metric must extract jsonPayload.durationMs."
  }

  assert {
    condition     = google_logging_metric.apphosting_request_latency.label_extractors["route_tier"] == "EXTRACT(jsonPayload.routeTier)"
    error_message = "App Hosting request latency logging metric must extract the route_tier label from jsonPayload.routeTier."
  }

  assert {
    condition     = strcontains(google_logging_metric.apphosting_request_latency.filter, "jsonPayload.status!=101")
    error_message = "App Hosting request latency logging metric filter must exclude HTTP 101 WebSocket upgrades."
  }

  assert {
    condition     = strcontains(google_logging_metric.apphosting_request_latency.filter, "jsonPayload.path=~\"^/api/\"")
    error_message = "App Hosting request latency logging metric filter must restrict paths to /api/."
  }

  assert {
    condition     = strcontains(google_logging_metric.apphosting_request_latency.filter, "NOT jsonPayload.path=~\"^/api/health/\"")
    error_message = "App Hosting request latency logging metric filter must exclude /api/health/ paths."
  }

  assert {
    condition     = google_monitoring_slo.apphosting_latency.goal == 0.95 && google_monitoring_slo.apphosting_latency.request_based_sli[0].distribution_cut[0].range[0].max == 1500
    error_message = "App Hosting fast API latency SLO must default to 95% under 1500ms."
  }

  assert {
    condition     = strcontains(google_monitoring_slo.apphosting_latency.request_based_sli[0].distribution_cut[0].distribution_filter, "metric.labels.route_tier=\"fast\"")
    error_message = "App Hosting fast API latency SLO must filter strictly to route_tier=\"fast\"."
  }

  assert {
    condition     = google_monitoring_slo.apphosting_ai_latency.goal == 0.95 && google_monitoring_slo.apphosting_ai_latency.request_based_sli[0].distribution_cut[0].range[0].max == 15000
    error_message = "App Hosting AI & voice latency SLO must default to 95% under 15000ms."
  }

  assert {
    condition     = strcontains(google_monitoring_slo.apphosting_ai_latency.request_based_sli[0].distribution_cut[0].distribution_filter, "metric.labels.route_tier=\"ai_voice\"")
    error_message = "App Hosting AI & voice latency SLO must filter strictly to route_tier=\"ai_voice\"."
  }

  assert {
    condition     = google_monitoring_alert_policy.apphosting_ai_latency_burn_rate.enabled == true
    error_message = "AI & voice latency SLO burn-rate alert policy must be planned and enabled."
  }

  assert {
    condition     = google_monitoring_slo.agy_availability.goal == 0.99
    error_message = "AGY availability SLO must default to 99%."
  }

  assert {
    condition     = google_monitoring_slo.agy_latency.goal == 0.95
    error_message = "AGY latency SLO must default to 95%."
  }

  assert {
    condition     = google_monitoring_slo.cloud_functions_availability.goal == 0.99
    error_message = "Cloud Functions v2 availability SLO must default to 99%."
  }

  assert {
    condition     = google_logging_metric.apphosting_server_errors.name == "little_heroes_apphosting_server_errors"
    error_message = "Log-based metric for repeated App Hosting server errors must be planned."
  }

  assert {
    condition     = google_logging_metric.agy_server_errors.name == "little_heroes_agy_server_errors"
    error_message = "Log-based metric for repeated AGY server errors must be planned."
  }

  assert {
    condition     = google_logging_metric.cloud_functions_errors.name == "little_heroes_cloud_functions_errors"
    error_message = "Log-based metric for repeated Cloud Functions v2 errors must be planned."
  }

  assert {
    condition     = google_monitoring_alert_policy.agy_repeated_server_errors.enabled == true
    error_message = "AGY repeated server errors alert policy must be enabled."
  }

  assert {
    condition     = google_monitoring_alert_policy.cloud_functions_repeated_errors.enabled == true
    error_message = "Cloud Functions v2 repeated errors alert policy must be enabled."
  }

  assert {
    condition     = google_monitoring_alert_policy.critical_security_events.display_name == "Little Heroes Critical Security Events & Rejection Spikes" && strcontains(google_monitoring_alert_policy.critical_security_events.conditions[0].condition_matched_log[0].filter, "passkey_clone_detected")
    error_message = "Managed security alert policy must match scripts/ledger/monitoring/security-alert-policy.json."
  }

  assert {
    condition     = strcontains(google_logging_metric.apphosting_server_errors.filter, "NOT jsonPayload.event=\"client_error\"")
    error_message = "App Hosting server error metric must exclude browser client_error logs."
  }

  assert {
    condition     = google_logging_metric.apphosting_client_errors.name == "little_heroes_apphosting_client_errors"
    error_message = "Dedicated client_error log-based counter metric must be planned."
  }

  assert {
    condition     = google_monitoring_alert_policy.apphosting_repeated_client_errors.display_name == "Little Heroes Repeated Client Errors"
    error_message = "Alert policy for repeated browser client errors must be planned."
  }

  assert {
    condition     = google_logging_metric.apphosting_rum_boot_stalls.name == "little_heroes_apphosting_rum_boot_stalls"
    error_message = "Dedicated client_rum boot_stall counter metric must be planned."
  }

  assert {
    condition     = google_monitoring_alert_policy.apphosting_rum_boot_stall_spike.display_name == "Little Heroes Startup Boot Stall Spike"
    error_message = "Alert policy for sustained boot_stall spikes must be planned."
  }

  assert {
    condition     = google_logging_metric.apphosting_rum_boot_stall_ms.metric_descriptor[0].value_type == "DISTRIBUTION"
    error_message = "boot_stall_ms metric must be a DISTRIBUTION log-based metric."
  }

  assert {
    condition     = google_logging_metric.apphosting_rum_lcp_ms.metric_descriptor[0].value_type == "DISTRIBUTION"
    error_message = "LCP metric must be a DISTRIBUTION log-based metric."
  }

  assert {
    condition     = google_logging_metric.apphosting_rum_inp_ms.metric_descriptor[0].value_type == "DISTRIBUTION"
    error_message = "INP metric must be a DISTRIBUTION log-based metric."
  }

  assert {
    condition     = google_logging_metric.apphosting_rum_cls_score.metric_descriptor[0].value_type == "DISTRIBUTION"
    error_message = "CLS metric must be a DISTRIBUTION log-based metric."
  }

  assert {
    condition     = length(google_billing_budget.project_budget.threshold_rules) == 4
    error_message = "Billing budget must include 50%, 80%, 100% current spend thresholds plus 100% forecasted spend."
  }
}

run "reject_family_topic_for_ops_webhook" {
  command = plan

  variables {
    ntfy_ops_webhook_url = "https://meshlink.tail9d175a.ts.net/little-heroes"
  }

  expect_failures = [
    var.ntfy_ops_webhook_url
  ]
}
