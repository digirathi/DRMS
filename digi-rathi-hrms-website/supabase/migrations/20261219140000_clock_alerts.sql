alter table hrms_private.email_outbox add column if not exists app_seen_at bigint;
