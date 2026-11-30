-- Steaming/fishing log, added ports, vessel certificates, client DPR forms.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users values ('00000000-0000-0000-0000-0000000005a1'), ('00000000-0000-0000-0000-0000000005b1');
insert into vessels (id, name, burn_rate_lph) values ('10000000-0000-0000-0000-000000000005', 'Accord', 42);
insert into vessel_members (vessel_id, user_id, role, display_name) values
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000005a1', 'skipper', 'Mel'),
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000005b1', 'crew', 'Deckhand');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000005a1';

-- steaming 2 h, fishing 6 h, steaming 1 h
insert into trips (id, vessel_id, number, started_at, ended_at) values
  ('20000000-0000-0000-0000-000000000051', '10000000-0000-0000-0000-000000000005', 1, '2026-11-30 06:00Z', '2026-11-30 15:00Z');
insert into trip_activity (id, trip_id, mode, started_at, ended_at, auto) values
  ('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000051', 'steaming', '2026-11-30 06:00Z', '2026-11-30 08:00Z', false),
  ('50000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000051', 'fishing', '2026-11-30 08:00Z', '2026-11-30 14:00Z', false),
  ('50000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000051', 'steaming', '2026-11-30 14:00Z', null, true);
do $$ begin
  insert into trip_activity (id, trip_id, mode, started_at) values ('50000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000051', 'fishing', '2026-11-30 14:30Z');
  raise exception 'FAIL: two open segments accepted';
exception when unique_violation then null;
end $$;
do $$ declare r record; begin
  select * into r from trip_mode_totals where trip_id = '20000000-0000-0000-0000-000000000051';
  if r.steaming_hours <> 3 or r.fishing_hours <> 6 then raise exception 'FAIL: hours % %', r.steaming_hours, r.fishing_hours; end if;
  if r.steaming_litres_est <> 126 or r.fishing_litres_est <> 252 then raise exception 'FAIL: litres % %', r.steaming_litres_est, r.fishing_litres_est; end if;
end $$;
reset role;
do $$ begin
  update vessels set steam_minutes = 0 where id = '10000000-0000-0000-0000-000000000005';
  raise exception 'FAIL: zero minutes accepted';
exception when check_violation then null;
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000005a1';

-- ports: added once, case ignored
insert into vessel_ports (id, vessel_id, name) values ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000005', 'Lerwick');
do $$ begin
  insert into vessel_ports (id, vessel_id, name) values ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000005', ' lerwick ');
  raise exception 'FAIL: duplicate port accepted';
exception when unique_violation then null;
end $$;

-- vessel certificates: a new liferaft service replaces the old one
select add_vessel_certificate('10000000-0000-0000-0000-000000000005', 'Liferaft service', 'LSA', '2025-12-01', current_date + 20, null, false, false);
select add_vessel_certificate('10000000-0000-0000-0000-000000000005', 'EPIRB battery', 'LSA', null, current_date + 400);
select add_vessel_certificate('10000000-0000-0000-0000-000000000005', 'liferaft service', 'LSA', current_date, current_date + 365);
do $$ begin
  if (select count(*) from vessel_certificates where lower(name) = 'liferaft service') <> 1 then raise exception 'FAIL: old liferaft cert not replaced'; end if;
  if exists (select 1 from vessel_certs_due) then raise exception 'FAIL: nothing should be due'; end if;
end $$;
select add_vessel_certificate('10000000-0000-0000-0000-000000000005', 'Medicine chest inspection', 'Medical', null, current_date - 3);
do $$ begin
  if (select days_left from vessel_certs_due where name = 'Medicine chest inspection') <> -3 then raise exception 'FAIL: overdue cert not in alerts'; end if;
  perform add_vessel_certificate('10000000-0000-0000-0000-000000000005', 'HRU', 'LSA', '2027-01-02', '2027-01-01');
  raise exception 'FAIL: expiry before issue accepted';
exception when check_violation then null;
end $$;

-- client DPR form, saved once by name, with its mailing list
insert into dpr_forms (id, vessel_id, name, sections, recipients) values
  ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000005', 'Brown & May DPR', '[{"title":"Daily log","fields":[{"label":"Activities","type":"textarea"}]}]', array['ops@example.com']);
do $$ begin
  insert into dpr_forms (vessel_id, name, sections) values ('10000000-0000-0000-0000-000000000005', 'brown & may dpr', '[]');
  raise exception 'FAIL: duplicate form name accepted';
exception when unique_violation then null;
end $$;

-- crew: see ports and vessel certs but cannot change them; like trips, the log and client forms are skippers' only
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000005b1';
do $$ begin
  if exists (select 1 from trip_activity) then raise exception 'FAIL: crew can see the trip log'; end if;
  if (select count(*) from vessel_ports) <> 1 then raise exception 'FAIL: crew cannot see ports'; end if;
  if (select count(*) from vessel_certificates) <> 3 then raise exception 'FAIL: crew cannot see vessel certs'; end if;
  if exists (select 1 from dpr_forms) then raise exception 'FAIL: crew can see client forms'; end if;
end $$;
delete from vessel_certificates;
do $$ begin
  insert into vessel_ports (id, vessel_id, name) values ('60000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000005', 'Ullapool');
  raise exception 'FAIL: crew added a port';
exception when insufficient_privilege then null;
end $$;
reset role;
do $$ begin
  if (select count(*) from vessel_certificates) <> 3 then raise exception 'FAIL: crew deleted vessel certs'; end if;
end $$;
\echo 'ALL STEAMING, PORT, VESSEL CERT AND DPR FORM TESTS PASSED'
