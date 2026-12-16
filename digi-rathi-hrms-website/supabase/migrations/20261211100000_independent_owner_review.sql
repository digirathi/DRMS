alter table hrms_private.employees
  add column independent_reviewer_id text references hrms_private.employees(id);
