resource "google_monitoring_custom_service" "apphosting" {
  project      = var.project_id
  service_id   = "little-heroes-apphosting"
  display_name = "Little Heroes App Hosting"
}

# Availability SLO: 99.5% of Cloud Run / App Hosting requests succeed (non-5xx) over a rolling 28-day window.
resource "google_monitoring_slo" "apphosting_availability" {
  project             = var.project_id
  service             = google_monitoring_custom_service.apphosting.service_id
  slo_id              = "apphosting-availability-28d"
  display_name        = "App Hosting Availability (${var.availability_slo_goal * 100}% / 28d)"
  goal                = var.availability_slo_goal
  rolling_period_days = 28

  request_based_sli {
    good_total_ratio {
      good_service_filter  = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND metric.labels.response_code_class!=\"5xx\""
      total_service_filter = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\""
    }
  }
}

# Latency SLO: 95% of Cloud Run / App Hosting requests complete under latency_threshold_ms over 28 days.
resource "google_monitoring_slo" "apphosting_latency" {
  project             = var.project_id
  service             = google_monitoring_custom_service.apphosting.service_id
  slo_id              = "apphosting-latency-28d"
  display_name        = "App Hosting Latency (${var.latency_slo_goal * 100}% < ${var.latency_threshold_ms}ms / 28d)"
  goal                = var.latency_slo_goal
  rolling_period_days = 28

  request_based_sli {
    distribution_cut {
      distribution_filter = "metric.type=\"run.googleapis.com/request_latencies\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\""
      range {
        max = var.latency_threshold_ms
      }
    }
  }
}

# Fast + slow burn-rate alert policy for App Hosting Availability SLO.
resource "google_monitoring_alert_policy" "apphosting_availability_burn_rate" {
  project               = var.project_id
  display_name          = "Little Heroes App Hosting Availability SLO Burn Rate"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "App Hosting error budget is burning too fast (5xx spike). Inspect Cloud Run service `${var.apphosting_service_name}` logs and recent deployments."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Fast burn (> 10x error budget burn over 1h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.apphosting_availability.id}\", \"3600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 10

      trigger {
        count = 1
      }
    }
  }

  conditions {
    display_name = "Slow burn (> 2x error budget burn over 6h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.apphosting_availability.id}\", \"21600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 2

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }
}

# Burn-rate alert policy for App Hosting Latency SLO.
resource "google_monitoring_alert_policy" "apphosting_latency_burn_rate" {
  project               = var.project_id
  display_name          = "Little Heroes App Hosting Latency SLO Burn Rate"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "App Hosting request latency is burning the 28-day error budget (> ${var.latency_threshold_ms}ms). Check Cloud Run cold starts, upstream Gemini/Pi relay latency, and concurrency."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Fast latency burn (> 10x error budget burn over 1h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.apphosting_latency.id}\", \"3600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 10

      trigger {
        count = 1
      }
    }
  }

  conditions {
    display_name = "Sustained latency burn (> 3x error budget burn over 6h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.apphosting_latency.id}\", \"21600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 3

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }
}

# ── AGY Cloud Run Service (little-heroes-rex-agy, us-central1) ────────────────

resource "google_monitoring_custom_service" "agy_service" {
  project      = var.project_id
  service_id   = "little-heroes-rex-agy"
  display_name = "Little Heroes Rex AGY Service"
}

# Availability SLO: 99% of AGY Cloud Run requests succeed (non-5xx) over a rolling 28-day window.
resource "google_monitoring_slo" "agy_availability" {
  project             = var.project_id
  service             = google_monitoring_custom_service.agy_service.service_id
  slo_id              = "agy-availability-28d"
  display_name        = "AGY Service Availability (${var.agy_availability_slo_goal * 100}% / 28d)"
  goal                = var.agy_availability_slo_goal
  rolling_period_days = 28

  request_based_sli {
    good_total_ratio {
      good_service_filter  = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.agy_service_name}\" AND resource.labels.location=\"${var.agy_region}\" AND metric.labels.response_code_class!=\"5xx\""
      total_service_filter = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.agy_service_name}\" AND resource.labels.location=\"${var.agy_region}\""
    }
  }
}

# Latency SLO: 95% of AGY Cloud Run requests complete under agy_latency_threshold_ms over 28 days.
resource "google_monitoring_slo" "agy_latency" {
  project             = var.project_id
  service             = google_monitoring_custom_service.agy_service.service_id
  slo_id              = "agy-latency-28d"
  display_name        = "AGY Service Latency (${var.agy_latency_slo_goal * 100}% < ${var.agy_latency_threshold_ms}ms / 28d)"
  goal                = var.agy_latency_slo_goal
  rolling_period_days = 28

  request_based_sli {
    distribution_cut {
      distribution_filter = "metric.type=\"run.googleapis.com/request_latencies\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.agy_service_name}\" AND resource.labels.location=\"${var.agy_region}\""
      range {
        max = var.agy_latency_threshold_ms
      }
    }
  }
}

resource "google_monitoring_alert_policy" "agy_availability_burn_rate" {
  project               = var.project_id
  display_name          = "Little Heroes AGY Service Availability SLO Burn Rate"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "AGY Cloud Run service `${var.agy_service_name}` (${var.agy_region}) error budget is burning too fast (5xx spike). Inspect Cloud Run revisions, Gemini credentials, and Firestore readiness."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Fast burn (> 10x error budget burn over 1h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.agy_availability.id}\", \"3600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 10

      trigger {
        count = 1
      }
    }
  }

  conditions {
    display_name = "Slow burn (> 2x error budget burn over 6h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.agy_availability.id}\", \"21600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 2

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }
}

resource "google_monitoring_alert_policy" "agy_latency_burn_rate" {
  project               = var.project_id
  display_name          = "Little Heroes AGY Service Latency SLO Burn Rate"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "AGY Cloud Run service `${var.agy_service_name}` (${var.agy_region}) request latency is burning the 28-day error budget (> ${var.agy_latency_threshold_ms}ms). Check cold starts, Gemini API latency, and Firestore persistence calls."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Fast latency burn (> 10x error budget burn over 1h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.agy_latency.id}\", \"3600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 10

      trigger {
        count = 1
      }
    }
  }

  conditions {
    display_name = "Sustained latency burn (> 3x error budget burn over 6h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.agy_latency.id}\", \"21600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 3

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }
}

# ── Firebase Cloud Functions v2 (us-central1) ─────────────────────────────────

resource "google_monitoring_custom_service" "cloud_functions" {
  project      = var.project_id
  service_id   = "little-heroes-cloud-functions"
  display_name = "Little Heroes Cloud Functions v2"
}

# Availability SLO: 99% of Firebase Cloud Functions v2 (Cloud Run revisions in us-central1, excluding AGY) succeed (non-5xx) over 28 days.
resource "google_monitoring_slo" "cloud_functions_availability" {
  project             = var.project_id
  service             = google_monitoring_custom_service.cloud_functions.service_id
  slo_id              = "cloud-functions-availability-28d"
  display_name        = "Cloud Functions v2 Availability (${var.functions_availability_slo_goal * 100}% / 28d)"
  goal                = var.functions_availability_slo_goal
  rolling_period_days = 28

  request_based_sli {
    good_total_ratio {
      good_service_filter  = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.location=\"${var.functions_region}\" AND resource.labels.service_name!=\"${var.agy_service_name}\" AND metric.labels.response_code_class!=\"5xx\""
      total_service_filter = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.location=\"${var.functions_region}\" AND resource.labels.service_name!=\"${var.agy_service_name}\""
    }
  }
}

resource "google_monitoring_alert_policy" "cloud_functions_availability_burn_rate" {
  project               = var.project_id
  display_name          = "Little Heroes Cloud Functions v2 Availability SLO Burn Rate"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Firebase Cloud Functions v2 in `${var.functions_region}` are burning error budget too fast (5xx spike). Inspect Cloud Run revision logs for `functions/` and `functions-ledger/` services."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Fast burn (> 10x error budget burn over 1h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.cloud_functions_availability.id}\", \"3600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 10

      trigger {
        count = 1
      }
    }
  }

  conditions {
    display_name = "Slow burn (> 2x error budget burn over 6h)"

    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.cloud_functions_availability.id}\", \"21600s\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 2

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }
}
