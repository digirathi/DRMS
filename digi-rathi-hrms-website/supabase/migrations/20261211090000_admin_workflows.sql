alter table hrms_private.employees
  add column auth_login_email text unique,
  add column probation_until date,
  add column notice_start date,
  add column notice_end date;

alter table hrms_private.leave_balances
  add column adjustments numeric(8,2) not null default 0,
  add column carry_days numeric(8,2) not null default 0,
  add column carry_expires date;
