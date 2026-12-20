# Log-based counter metric for repeated App Hosting / Cloud Run server errors (severity >= ERROR or HTTP 5xx).
resource "google_logging_metric" "apphosting_server_errors" {
  project     = var.project_id
  name        = "little_heroes_apphosting_server_errors"
  description = "Counts App Hosting / Cloud Run ERROR+ logs and HTTP 5xx responses."
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.apphosting_service_name}\" AND (severity>=ERROR OR httpRequest.status>=500)"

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
    content   = "App Hosting logged >= ${var.server_error_threshold} server errors (severity >= ERROR or HTTP 5xx) within 5 minutes.\n\n### Operator Triage\n1. Open Cloud Logging filtered by `resource.type=\"cloud_run_revision\" resource.labels.service_name=\"${var.apphosting_service_name}\" (severity>=ERROR OR httpRequest.status>=500)`.\n2. Correlate `traceId` / `requestId` fields across Express and upstream relays."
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
