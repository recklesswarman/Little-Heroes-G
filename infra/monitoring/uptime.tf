# 1. App Hosting fast liveness probe (server.js GET /api/health/live -> 200 "OK").
#    Cloud Run answers /healthz itself with a 404, so the hosted site is probed on /api/health/live.
resource "google_monitoring_uptime_check_config" "apphosting_healthz" {
  project      = var.project_id
  display_name = "Little Heroes App Hosting /api/health/live"
  timeout      = "10s"
  period       = var.uptime_check_period

  http_check {
    path           = "/api/health/live"
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_value = 200
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.apphosting_host
    }
  }

  content_matchers {
    content = "OK"
    matcher = "CONTAINS_STRING"
  }
}

# 2. App Hosting live stream health endpoint (server.js GET /api/health/streams -> 200 {"ok":true,...})
resource "google_monitoring_uptime_check_config" "apphosting_streams_health" {
  project      = var.project_id
  display_name = "Little Heroes App Hosting /api/health/streams"
  timeout      = "10s"
  period       = var.uptime_check_period

  http_check {
    path           = "/api/health/streams"
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_value = 200
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.apphosting_host
    }
  }

  content_matchers {
    content = "\"ok\":true"
    matcher = "CONTAINS_STRING"
  }
}

# 3. App Hosting readiness probe (server.js GET /readyz -> 200 {"status":...,"checks":...})
resource "google_monitoring_uptime_check_config" "apphosting_readyz" {
  project      = var.project_id
  display_name = "Little Heroes App Hosting /readyz"
  timeout      = "10s"
  period       = var.uptime_check_period

  http_check {
    path           = "/readyz"
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_value = 200
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.apphosting_host
    }
  }

  content_matchers {
    content = "\"checks\""
    matcher = "CONTAINS_STRING"
  }
}

# 4. Cloudflare Workers AI image proxy health endpoint (cloudflare-worker/worker.js GET /health)
resource "google_monitoring_uptime_check_config" "cloudflare_worker_health" {
  project      = var.project_id
  display_name = "Little Heroes Cloudflare Worker /health"
  timeout      = "10s"
  period       = var.uptime_check_period

  http_check {
    path           = "/health"
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_value = 200
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.cloudflare_worker_host
    }
  }

  content_matchers {
    content = "\"status\":\"ok\""
    matcher = "CONTAINS_STRING"
  }
}

# 5. AGY Cloud Run liveness probe (little-heroes-agy-service/main.py GET /health -> 200 {"status":"ok",...}; read-only)
resource "google_monitoring_uptime_check_config" "agy_health" {
  project      = var.project_id
  display_name = "Little Heroes AGY Service /health"
  timeout      = "10s"
  period       = var.uptime_check_period

  http_check {
    path           = "/health"
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_value = 200
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.agy_service_host
    }
  }

  content_matchers {
    content = "\"status\":\"ok\""
    matcher = "CONTAINS_STRING"
  }
}

# 6. AGY Cloud Run readiness probe (little-heroes-agy-service/main.py GET /ready -> 200 {"status":"ok",...}; read-only, no Gemini calls or Firestore writes)
resource "google_monitoring_uptime_check_config" "agy_ready" {
  project      = var.project_id
  display_name = "Little Heroes AGY Service /ready"
  timeout      = "10s"
  period       = var.uptime_check_period

  http_check {
    path           = "/ready"
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_value = 200
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.agy_service_host
    }
  }

  content_matchers {
    content = "\"status\":\"ok\""
    matcher = "CONTAINS_STRING"
  }
}

locals {
  uptime_checks = {
    apphosting_healthz = {
      display_name = "App Hosting /api/health/live"
      check_id     = google_monitoring_uptime_check_config.apphosting_healthz.uptime_check_id
      runbook      = "Check Firebase App Hosting / Cloud Run revisions and logs for ${var.apphosting_host}/api/health/live."
    }
    apphosting_streams = {
      display_name = "App Hosting /api/health/streams"
      check_id     = google_monitoring_uptime_check_config.apphosting_streams_health.uptime_check_id
      runbook      = "Inspect stream telemetry and Express server logs for ${var.apphosting_host}/api/health/streams."
    }
    apphosting_readyz = {
      display_name = "App Hosting /readyz"
      check_id     = google_monitoring_uptime_check_config.apphosting_readyz.uptime_check_id
      runbook      = "Inspect critical dependency checks (Gemini, Rex relay, Pi relay, Firestore) on ${var.apphosting_host}/readyz and App Hosting logs."
    }
    cloudflare_worker = {
      display_name = "Cloudflare Worker /health"
      check_id     = google_monitoring_uptime_check_config.cloudflare_worker_health.uptime_check_id
      runbook      = "Inspect Cloudflare Workers AI bindings, daily neuron quota, and Worker logs for ${var.cloudflare_worker_host}/health."
    }
    agy_health = {
      display_name = "AGY Service /health"
      check_id     = google_monitoring_uptime_check_config.agy_health.uptime_check_id
      runbook      = "Inspect Cloud Run service `${var.agy_service_name}` in `${var.agy_region}` revisions and logs for ${var.agy_service_host}/health."
    }
    agy_ready = {
      display_name = "AGY Service /ready"
      check_id     = google_monitoring_uptime_check_config.agy_ready.uptime_check_id
      runbook      = "Inspect Gemini credentials and Firestore readiness checks for `${var.agy_service_name}` (${var.agy_service_host}/ready)."
    }
  }
}

resource "google_monitoring_alert_policy" "uptime_check_failed" {
  for_each              = local.uptime_checks
  project               = var.project_id
  display_name          = "Little Heroes Uptime Failed: ${each.value.display_name}"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Uptime check failed from multiple probe regions for **${each.value.display_name}**.\n\n### Operator Triage\n${each.value.runbook}"
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "${each.value.display_name} failing from >= 2 probe locations"

    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.labels.check_id=\"${each.value.check_id}\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 1

      aggregations {
        alignment_period     = "300s"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        group_by_fields      = ["resource.label.host"]
      }

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }
}
