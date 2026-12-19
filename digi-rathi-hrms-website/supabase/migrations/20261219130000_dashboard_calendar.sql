-- Store the sealed calendar summary separately from onboarding documents.
alter table hrms_private.employee_onboarding add column if not exists calendar_fields text;
alter table hrms_private.employees add column if not exists probation_reviewed_until date;
