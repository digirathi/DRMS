create table hrms_private.employee_onboarding (
  employee_id text primary key references hrms_private.employees(id),
  record text not null
);
alter table hrms_private.employee_onboarding enable row level security;
revoke all on hrms_private.employee_onboarding from public, anon, authenticated;
grant all on hrms_private.employee_onboarding to service_role;
