-- Team leads retain employee permissions. Only the department leave projection is added.
alter table hrms_private.employees add column if not exists team_lead integer not null default 0 check (team_lead in (0,1));
