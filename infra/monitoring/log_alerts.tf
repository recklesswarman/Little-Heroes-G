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

# Log-based counter metric for repeated AGY Cloud Run service errors (severity >= ERROR or HTTP 5xx).
resource "google_logging_metric" "agy_server_errors" {
  project     = var.project_id
  name        = "little_heroes_agy_server_errors"
  description = "Counts little-heroes-rex-agy Cloud Run ERROR+ logs and HTTP 5xx responses."
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.agy_service_name}\" AND resource.labels.location=\"${var.agy_region}\" AND (severity>=ERROR OR httpRequest.status>=500)"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

resource "google_monitoring_alert_policy" "agy_repeated_server_errors" {
  project               = var.project_id
  display_name          = "Little Heroes AGY Service Repeated Server Errors"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "AGY Cloud Run service `${var.agy_service_name}` (${var.agy_region}) logged >= ${var.agy_error_threshold} server errors (severity >= ERROR or HTTP 5xx) within 5 minutes.\n\n### Operator Triage\n1. Open Cloud Logging filtered by `resource.type=\"cloud_run_revision\" resource.labels.service_name=\"${var.agy_service_name}\" resource.labels.location=\"${var.agy_region}\" (severity>=ERROR OR httpRequest.status>=500)`.\n2. Check Gemini API quota/keys, Firestore persistence errors, and recent revisions."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "AGY server errors >= ${var.agy_error_threshold} in 5 minutes"

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.agy_server_errors.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = var.agy_error_threshold - 1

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

# Log-based counter metric for repeated Firebase Cloud Functions v2 errors in us-central1 (excluding AGY).
resource "google_logging_metric" "cloud_functions_errors" {
  project     = var.project_id
  name        = "little_heroes_cloud_functions_errors"
  description = "Counts Firebase Cloud Functions v2 ERROR+ logs and HTTP 5xx responses in us-central1."
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.location=\"${var.functions_region}\" AND resource.labels.service_name!=\"${var.agy_service_name}\" AND (severity>=ERROR OR httpRequest.status>=500)"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

resource "google_monitoring_alert_policy" "cloud_functions_repeated_errors" {
  project               = var.project_id
  display_name          = "Little Heroes Cloud Functions v2 Repeated Errors"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Firebase Cloud Functions v2 in `${var.functions_region}` logged >= ${var.functions_error_threshold} errors (severity >= ERROR or HTTP 5xx) within 5 minutes.\n\n### Operator Triage\n1. Open Cloud Logging filtered by `resource.type=\"cloud_run_revision\" resource.labels.location=\"${var.functions_region}\" resource.labels.service_name!=\"${var.agy_service_name}\" (severity>=ERROR OR httpRequest.status>=500)`.\n2. Group by `resource.labels.service_name` to identify the failing function (`functions/` or `functions-ledger/`)."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Cloud Functions v2 errors >= ${var.functions_error_threshold} in 5 minutes"

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.cloud_functions_errors.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = var.functions_error_threshold - 1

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

# Declarative Terraform counterpart to scripts/ledger/monitoring/security-alert-policy.json.
resource "google_monitoring_alert_policy" "critical_security_events" {
  project               = var.project_id
  display_name          = "Little Heroes Critical Security Events & Rejection Spikes"
  combiner              = "OR"
  enabled               = true
  notification_channels = local.operator_notification_channels

  documentation {
    content   = "Triggers when any Little Heroes backend service logs a critical security anomaly (`passkey_clone_detected`, `security_audit_write_failed`, PIN/passkey lockouts with `outcome=\"just_locked\"`, or security-category ERROR/WARNING rejection spikes).\n\n### Operator Triage Runbook\n1. **Passkey clone detection (`jsonPayload.event=\"passkey_clone_detected\"`)**\n   - Filter Cloud Logging: `jsonPayload.category=\"security\" AND jsonPayload.event=\"passkey_clone_detected\"`.\n   - Inspect `jsonPayload.householdTag`, `jsonPayload.actorUidTag`, `jsonPayload.details.credentialId`, `jsonPayload.details.storedCounter`, and `jsonPayload.details.newCounter`.\n   - Verify in `households/{code}/security_audit` whether concurrent replay or a cloned hardware authenticator occurred; if unexpected, remove the compromised credential via `removePasskey` and rotate the parent PIN.\n2. **Audit write failure (`jsonPayload.event=\"security_audit_write_failed\"`)**\n   - Filter Cloud Logging: `jsonPayload.category=\"security\" AND jsonPayload.event=\"security_audit_write_failed\"`.\n   - Check Firestore quotas, IAM permissions for the `functions-ledger` service account, and `jsonPayload.error`.\n   - Confirm structured Cloud Logging entries remain intact while Firestore audit writes recover.\n3. **PIN or passkey lockout (`jsonPayload.outcome=\"just_locked\"`)**\n   - Filter Cloud Logging: `jsonPayload.category=\"security\" AND jsonPayload.outcome=\"just_locked\"`.\n   - Check `jsonPayload.event` (`pin_verify` or `passkey_auth`), `jsonPayload.deviceTag`, and `jsonPayload.details.failedAttempts`.\n   - Distinguish accidental child PIN guesses on a family tablet from repeated probing across multiple devices or off-network callers.\n4. **Sustained security rejection spikes (`jsonPayload.category=\"security\"`)**\n   - Filter Cloud Logging: `jsonPayload.category=\"security\" AND severity>=WARNING`.\n   - Group by `jsonPayload.service`, `jsonPayload.event`, `jsonPayload.reason`, and `jsonPayload.callerIpHash` (or `jsonPayload.ipHash`).\n   - Check for repeated `origin_blocked`, `netguard_auth_rejected`, `calendar_auth_rejected`, `rex_relay_auth_rejected`, `retired_household_code`, `auth_denied`, or `auth_household_forbidden` bursts.\n   - If a single `callerIpHash` or revoked device is probing, confirm throttling (`shouldLogSecurityEvent`) is holding log volume flat and verify firewall / relay token rotation if needed."
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Critical security event, lockout, or security rejection logged"

    condition_matched_log {
      filter = "jsonPayload.category=\"security\" AND (jsonPayload.event=\"passkey_clone_detected\" OR jsonPayload.event=\"security_audit_write_failed\" OR (jsonPayload.event=\"pin_verify\" AND jsonPayload.outcome=\"just_locked\") OR (jsonPayload.event=\"passkey_auth\" AND jsonPayload.outcome=\"just_locked\") OR jsonPayload.event=\"parent_removed\" OR jsonPayload.event=\"retired_household_code\" OR jsonPayload.event=\"origin_blocked\" OR jsonPayload.event=\"netguard_auth_rejected\" OR jsonPayload.event=\"calendar_auth_rejected\" OR jsonPayload.event=\"rex_relay_auth_rejected\" OR jsonPayload.event=\"auth_denied\" OR jsonPayload.event=\"auth_household_forbidden\" OR severity=\"ERROR\")"
    }
  }

  alert_strategy {
    notification_rate_limit {
      period = "300s"
    }
    auto_close = "604800s"
  }
}
