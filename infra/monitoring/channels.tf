# Independent operator email channel so alerts still deliver if the home Raspberry Pi is offline.
resource "google_monitoring_notification_channel" "operator_email" {
  project      = var.project_id
  display_name = "Little Heroes Operator Email"
  type         = "email"
  enabled      = true

  labels = {
    email_address = var.operator_email
  }
}

# Optional dedicated ntfy ops webhook channel (never the family little-heroes topic).
resource "google_monitoring_notification_channel" "ntfy_ops_webhook" {
  count        = var.ntfy_ops_webhook_url != "" ? 1 : 0
  project      = var.project_id
  display_name = "Little Heroes Ops ntfy Webhook"
  type         = "webhook_tokenauth"
  enabled      = true

  labels = {
    url = var.ntfy_ops_webhook_url
  }

  dynamic "sensitive_labels" {
    for_each = nonsensitive(var.ntfy_ops_webhook_token != "") ? [1] : []
    content {
      auth_token = var.ntfy_ops_webhook_token
    }
  }
}

locals {
  operator_notification_channels = concat(
    [google_monitoring_notification_channel.operator_email.id],
    [for ch in google_monitoring_notification_channel.ntfy_ops_webhook : ch.id]
  )
}
