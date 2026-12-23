# Log-based counter metric for repeated App Hosting / Cloud Run server errors (severity >= ERROR or HTTP 5xx),
# explicitly excluding browser-reported client_error telemetry logs.
resource "google_logging_metric" "apphosting_server_errors" {
  project     = var.project_id
  name        = "little_heroes_apphosting_server_errors"
  description = "Counts App Hosting / Cloud Run ERROR+ logs and HTTP 5xx responses, excluding client_error telemetry."
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND (severity>=ERROR OR httpRequest.status>=500) AND NOT jsonPayload.event=\"client_error\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

# Alert policy for repeated server errors on App Hosting.
resource "google_monitoring_alert_policy" "apphosting_repeated_server_errors" {
  project               = var.project_id
  display_name          = "Little Heroes App Hosting Repeated Server Errors"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "App Hosting logged >= ${var.server_error_threshold} server errors (severity >= ERROR or HTTP 5xx, excluding browser `client_error` telemetry) within 5 minutes.\n\n### Operator Triage\n1. Open Cloud Logging filtered by `resource.type=\"cloud_run_revision\" resource.labels.service_name=\"${var.apphosting_service_name}\" (severity>=ERROR OR httpRequest.status>=500) NOT jsonPayload.event=\"client_error\"`.\n2. Correlate `traceId` / `requestId` fields across Express and upstream relays."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "App Hosting server errors >= ${var.server_error_threshold} in 5 minutes"

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.apphosting_server_errors.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = var.server_error_threshold - 1

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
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

# Log-based counter metric for browser client_error telemetry events (bounded allowlisted labels only).
resource "google_logging_metric" "apphosting_client_errors" {
  project     = var.project_id
  name        = "little_heroes_apphosting_client_errors"
  description = "Counts browser client_error telemetry logs ingested via POST /api/telemetry/errors."
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND jsonPayload.event=\"client_error\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "route"
      value_type  = "STRING"
      description = "Canonical allowlisted route path."
    }

    labels {
      key         = "severity"
      value_type  = "STRING"
      description = "Allowlisted client severity (fatal, error, warning)."
    }
  }

  label_extractors = {
    route    = "EXTRACT(jsonPayload.route)"
    severity = "EXTRACT(jsonPayload.clientSeverity)"
  }
}

# Alert policy for repeated browser client_error telemetry spikes.
resource "google_monitoring_alert_policy" "apphosting_repeated_client_errors" {
  project               = var.project_id
  display_name          = "Little Heroes Repeated Client Errors"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Browser clients reported >= ${var.client_error_threshold} `client_error` telemetry events within 5 minutes.\n\n### Operator Triage\n1. Open Cloud Logging filtered by `resource.type=\"cloud_run_revision\" resource.labels.service_name=\"${var.apphosting_service_name}\" jsonPayload.event=\"client_error\"`.\n2. Group by `jsonPayload.route`, `jsonPayload.clientSeverity`, `jsonPayload.kind`, and `jsonPayload.release` to isolate client regressions."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Browser client errors >= ${var.client_error_threshold} in 5 minutes"

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.apphosting_client_errors.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = var.client_error_threshold - 1

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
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

# Log-based counter metric for fleet-wide client_rum boot_stall events.
resource "google_logging_metric" "apphosting_rum_boot_stalls" {
  project     = var.project_id
  name        = "little_heroes_apphosting_rum_boot_stalls"
  description = "Counts client_rum boot_stall startup stall events across all App Hosting instances."
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND jsonPayload.event=\"client_rum\" AND jsonPayload.hasBootStall=true"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "route"
      value_type  = "STRING"
      description = "Canonical allowlisted route path."
    }
  }

  label_extractors = {
    route = "EXTRACT(jsonPayload.route)"
  }
}

# Alert policy for sustained client_rum boot_stall spikes across all instances.
resource "google_monitoring_alert_policy" "apphosting_rum_boot_stall_spike" {
  project               = var.project_id
  display_name          = "Little Heroes Startup Boot Stall Spike"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Clients reported >= ${var.boot_stall_threshold} `boot_stall` startup timeouts in 5 minutes sustained across the fleet.\n\n### Operator Triage\n1. Open Cloud Logging filtered by `resource.type=\"cloud_run_revision\" resource.labels.service_name=\"${var.apphosting_service_name}\" jsonPayload.event=\"client_rum\" jsonPayload.hasBootStall=true`.\n2. Inspect `jsonPayload.route`, `jsonPayload.release`, and `jsonPayload.bootStallMs`, and check recent deploys or CDN/service-worker cache issues."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Sustained boot_stall events >= ${var.boot_stall_threshold} per 5 minutes"

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.apphosting_rum_boot_stalls.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = var.boot_stall_threshold - 1

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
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

# Log-based distribution metric for fleet-wide boot_stall_ms durations.
resource "google_logging_metric" "apphosting_rum_boot_stall_ms" {
  project         = var.project_id
  name            = "little_heroes_apphosting_rum_boot_stall_ms"
  description     = "Distribution of client_rum boot_stall_ms durations (ms) across all App Hosting instances."
  filter          = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND jsonPayload.event=\"client_rum\" AND jsonPayload.bootStallMs>0"
  value_extractor = "EXTRACT(jsonPayload.bootStallMs)"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "DISTRIBUTION"
    unit        = "ms"

    labels {
      key         = "route"
      value_type  = "STRING"
      description = "Canonical allowlisted route path."
    }
  }

  label_extractors = {
    route = "EXTRACT(jsonPayload.route)"
  }

  bucket_options {
    exponential_buckets {
      num_finite_buckets = 20
      growth_factor      = 1.5
      scale              = 500
    }
  }
}

# Log-based distribution metric for fleet-wide Largest Contentful Paint (LCP).
resource "google_logging_metric" "apphosting_rum_lcp_ms" {
  project         = var.project_id
  name            = "little_heroes_apphosting_rum_lcp_ms"
  description     = "Distribution of client_rum LCP Web Vital measurements (ms) across all App Hosting instances."
  filter          = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND jsonPayload.event=\"client_rum\" AND jsonPayload.lcpMs>0"
  value_extractor = "EXTRACT(jsonPayload.lcpMs)"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "DISTRIBUTION"
    unit        = "ms"

    labels {
      key         = "route"
      value_type  = "STRING"
      description = "Canonical allowlisted route path."
    }
  }

  label_extractors = {
    route = "EXTRACT(jsonPayload.route)"
  }

  bucket_options {
    exponential_buckets {
      num_finite_buckets = 20
      growth_factor      = 1.5
      scale              = 100
    }
  }
}

# Log-based distribution metric for fleet-wide Interaction to Next Paint (INP).
resource "google_logging_metric" "apphosting_rum_inp_ms" {
  project         = var.project_id
  name            = "little_heroes_apphosting_rum_inp_ms"
  description     = "Distribution of client_rum INP Web Vital measurements (ms) across all App Hosting instances."
  filter          = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND jsonPayload.event=\"client_rum\" AND jsonPayload.inpMs>0"
  value_extractor = "EXTRACT(jsonPayload.inpMs)"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "DISTRIBUTION"
    unit        = "ms"

    labels {
      key         = "route"
      value_type  = "STRING"
      description = "Canonical allowlisted route path."
    }
  }

  label_extractors = {
    route = "EXTRACT(jsonPayload.route)"
  }

  bucket_options {
    exponential_buckets {
      num_finite_buckets = 20
      growth_factor      = 1.5
      scale              = 16
    }
  }
}

# Log-based distribution metric for fleet-wide Cumulative Layout Shift (CLS).
resource "google_logging_metric" "apphosting_rum_cls_score" {
  project         = var.project_id
  name            = "little_heroes_apphosting_rum_cls_score"
  description     = "Distribution of client_rum CLS Web Vital scores across all App Hosting instances."
  filter          = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND jsonPayload.event=\"client_rum\" AND jsonPayload.clsScore>=0"
  value_extractor = "EXTRACT(jsonPayload.clsScore)"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "DISTRIBUTION"
    unit        = "1"

    labels {
      key         = "route"
      value_type  = "STRING"
      description = "Canonical allowlisted route path."
    }
  }

  label_extractors = {
    route = "EXTRACT(jsonPayload.route)"
  }

  bucket_options {
    linear_buckets {
      num_finite_buckets = 20
      width              = 0.05
      offset             = 0
    }
  }
}

# Declarative Terraform counterpart to scripts/ledger/monitoring/ledger-alert-policy.json.
resource "google_monitoring_alert_policy" "ledger_drift_and_mirror_errors" {
  project               = var.project_id
  display_name          = "Little Heroes Ledger Drift & Mirror Errors"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Triggers whenever `ledgerReconcileNightly` logs balance drift (`reconcile_drift`) or a reconciliation failure (`ledger_reconcile_error`), or when `ledgerMirrorWalletSummary` logs a mirror failure (`ledger_mirror_error`).\n\n### Operator Triage\n1. Open Cloud Logging and filter by `jsonPayload.event=(\"reconcile_drift\" OR \"ledger_reconcile_error\" OR \"ledger_mirror_error\" OR \"ledger_mirror_stale_event_dropped\")`.\n2. Inspect `jsonPayload.householdCode` (hashed tag), `jsonPayload.heroId`, `jsonPayload.mismatches`, and `jsonPayload.consecutiveDriftDays`.\n3. Check `households/{code}/ledger_reports/{dateKey}` in Firestore for the full reconciliation report."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Ledger reconcile drift, reconcile error, or mirror error logged"

    condition_matched_log {
      filter = "jsonPayload.event=\"reconcile_drift\" OR jsonPayload.event=\"ledger_reconcile_error\" OR jsonPayload.event=\"ledger_mirror_error\" OR jsonPayload.event=\"ledger_mirror_stale_event_dropped\""
    }
  }

  alert_strategy {
    notification_rate_limit {
      period = "300s"
    }
    auto_close = "604800s"
  }
}
