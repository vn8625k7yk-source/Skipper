-- Crew details, certificates, approved for sea, guard jobs, DPRs and engineer checks.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users values
  ('00000000-0000-0000-0000-0000000004a1'), -- skipper
  ('00000000-0000-0000-0000-0000000004b1'), -- new deckhand
  ('00000000-0000-0000-0000-0000000004c1'); -- engineer
insert into vessels (id, name) values ('10000000-0000-0000-0000-000000000004', 'Accord');
insert into vessel_members (vessel_id, user_id, role, display_name) values
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004a1', 'skipper', 'Peter'),
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004c1', 'engineer', 'Sam Engineer');

set role authenticated;

-- skipper: one induction and one SOP, a join link, a fishing trip and a guard job
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004a1';
insert into safety_documents (id, vessel_id, kind, title) values
  ('30000000-0000-0000-0000-000000000041', '10000000-0000-0000-0000-000000000004', 'induction', 'Vessel induction'),
  ('30000000-0000-0000-0000-000000000042', '10000000-0000-0000-0000-000000000004', 'sop', 'SOP: Hauling');
select issue_safety_revision('30000000-0000-0000-0000-000000000041', '{"items":["Muster point"]}');
select issue_safety_revision('30000000-0000-0000-0000-000000000042', '{"sections":["Stand clear"]}');
select new_join_link('10000000-0000-0000-0000-000000000004') as link \gset
insert into trips (id, vessel_id, number, started_at, ended_at) values ('20000000-0000-0000-0000-000000000041', '10000000-0000-0000-0000-000000000004', 1, now() - interval '3 days', now() - interval '1 day');
do $$ begin
  insert into trips (id, vessel_id, number, started_at, ended_at, trip_type) values ('20000000-0000-0000-0000-000000000049', '10000000-0000-0000-0000-000000000004', 9, now(), now(), 'guard');
  raise exception 'FAIL: guard job without client or day rate accepted';
exception when check_violation then null;
end $$;
insert into trips (id, vessel_id, number, started_at, trip_type, guard_client, guard_site, guard_ref, day_rate)
values ('20000000-0000-0000-0000-000000000042', '10000000-0000-0000-0000-000000000004', 2, now(), 'guard', 'Example Offshore Wind', 'Export cable', 'PO-1', 2500);

-- ---------- deckhand joins and gives details ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004b1';
select join_vessel(:'link', 'Jamie Ross', 'Deckhand');
insert into crew_profiles (vessel_id, user_id, address, date_of_birth, nok_name, nok_relationship, nok_phone, consent_text)
values ('10000000-0000-0000-0000-000000000004', auth.uid(), '1 Harbour Road', '1995-04-02', 'Anna Ross', 'Wife', '07700 900123', 'I agree...');
insert into crew_medical (vessel_id, user_id, medication) values ('10000000-0000-0000-0000-000000000004', auth.uid(), 'Inhaler');
do $$ begin
  if (select approved from sea_readiness('10000000-0000-0000-0000-000000000004', auth.uid())) then raise exception 'FAIL: approved with nothing done'; end if;
  if (select cardinality(missing_certs) from sea_readiness('10000000-0000-0000-0000-000000000004', auth.uid())) <> 5 then raise exception 'FAIL: expected 5 missing certs'; end if;
end $$;
-- certificates: four in date, the medical expired
insert into crew_certificates (vessel_id, user_id, cert_type, completed_on, expires_on) values
  ('10000000-0000-0000-0000-000000000004', auth.uid(), 'Sea Survival', '2024-03-01', '2029-03-01'),
  ('10000000-0000-0000-0000-000000000004', auth.uid(), 'Fire Fighting', '2024-03-02', null),
  ('10000000-0000-0000-0000-000000000004', auth.uid(), 'First Aid', '2024-03-03', '2029-03-03'),
  ('10000000-0000-0000-0000-000000000004', auth.uid(), 'safety awareness', '2024-03-04', null),
  ('10000000-0000-0000-0000-000000000004', auth.uid(), 'Medical (ENG1)', '2022-01-01', '2024-01-01');
do $$ begin
  if (select missing_certs from sea_readiness('10000000-0000-0000-0000-000000000004', auth.uid())) <> array['Medical (ENG1)'] then raise exception 'FAIL: expired medical not caught'; end if;
end $$;
-- expiry before course date refused
do $$ begin
  insert into crew_certificates (vessel_id, user_id, cert_type, completed_on, expires_on) values ('10000000-0000-0000-0000-000000000004', auth.uid(), 'VHF', '2024-01-01', '2023-01-01');
  raise exception 'FAIL: expiry before completion accepted';
exception when check_violation then null;
end $$;
-- crew cannot remove certs (skippers manage them), cannot read DPRs or trips
delete from crew_certificates where user_id = auth.uid();
do $$ begin
  if (select count(*) from crew_certificates where user_id = auth.uid()) <> 5 then raise exception 'FAIL: crew removed a certificate'; end if;
  if (select count(*) from trips) <> 0 then raise exception 'FAIL: deck crew sees trips'; end if;
end $$;
-- induction and SOP
insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name, inducted_by)
values ('10000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000041', 1, 'Inducted', 'Jamie Ross', '00000000-0000-0000-0000-0000000004a1');
insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name)
values ('10000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000042', 1, 'Read and happy', 'Jamie Ross');

-- ---------- engineer cannot see the deckhand's details or medication ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004c1';
do $$ begin
  if (select count(*) from crew_profiles) <> 0 then raise exception 'FAIL: engineer sees crew profiles'; end if;
  if (select count(*) from crew_medical) <> 0 then raise exception 'FAIL: engineer sees medication'; end if;
  if (select count(*) from crew_certificates) <> 0 then raise exception 'FAIL: engineer sees other crew certs'; end if;
end $$;
-- engineer records a daily check with one problem; deck crew cannot
insert into maintenance_check_records (vessel_id, kind, trip_id, items)
values ('10000000-0000-0000-0000-000000000004', 'daily', '20000000-0000-0000-0000-000000000041',
  '[{"item":"Oil level","ok":true},{"item":"Bilge alarm","ok":false,"note":"Not sounding"}]');
do $$ begin
  if (select problems from maintenance_check_records where vessel_id = '10000000-0000-0000-0000-000000000004') <> 1 then raise exception 'FAIL: problem count'; end if;
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004b1';
do $$ begin
  insert into maintenance_check_records (vessel_id, kind, items) values ('10000000-0000-0000-0000-000000000004', 'daily', '[]');
  raise exception 'FAIL: deck crew recorded a maintenance check';
exception when insufficient_privilege then null;
end $$;

-- ---------- skipper: sees details, cannot tick an unready crew member, fixes the medical, approves ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004a1';
do $$ begin
  if (select medication from crew_medical where user_id = '00000000-0000-0000-0000-0000000004b1') <> 'Inhaler' then raise exception 'FAIL: skipper cannot see medication'; end if;
  if (select count(*) from crew_sea_readiness where vessel_id = '10000000-0000-0000-0000-000000000004') <> 3 then raise exception 'FAIL: skipper should see readiness for all 3'; end if;
end $$;
do $$ begin
  insert into trip_crew (trip_id, user_id) values ('20000000-0000-0000-0000-000000000042', '00000000-0000-0000-0000-0000000004b1');
  raise exception 'FAIL: unready crew ticked aboard';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
end $$;
insert into crew_certificates (vessel_id, user_id, cert_type, completed_on, expires_on)
values ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004b1', 'Medical (ENG1)', '2026-01-10', '2028-01-10');
select approve_member('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004b1', 'crew');
do $$ begin
  if not (select approved from sea_readiness('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004b1')) then raise exception 'FAIL: should be approved for sea'; end if;
end $$;
insert into trip_crew (trip_id, user_id) values ('20000000-0000-0000-0000-000000000042', '00000000-0000-0000-0000-0000000004b1');

-- DPR: only on guard jobs
do $$ begin
  insert into daily_progress_reports (trip_id, report_date, status, signed_name) values ('20000000-0000-0000-0000-000000000041', current_date, 'On station', 'Peter');
  raise exception 'FAIL: DPR on a fishing trip';
exception when insufficient_privilege then null;
end $$;
insert into daily_progress_reports (trip_id, report_date, status, activities, vessels_warned, signed_name, auto)
values ('20000000-0000-0000-0000-000000000042', current_date, 'On station, guarding', '11:40 warned a vessel off', 1, 'Peter',
  '{"wind":"NW F3","sea_m":1.7,"tide":"Flood 2.8 m","tide_cycle":"taking off"}');

-- ---------- crew member's rights: erase their own details; removal and the 12-month purge ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004b1';
do $$ begin
  if (select count(*) from daily_progress_reports) <> 0 then raise exception 'FAIL: crew sees DPRs'; end if;
end $$;
select erase_my_personal_data('10000000-0000-0000-0000-000000000004');
do $$ begin
  if (select count(*) from crew_medical) + (select count(*) from crew_profiles) <> 0 then raise exception 'FAIL: erase did not delete'; end if;
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004a1';
select remove_member('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004c1');
reset role;
-- the engineer gave details before leaving; they are kept for 12 months, then purged
insert into crew_profiles (vessel_id, user_id, address, date_of_birth, nok_name, nok_phone, consent_text)
values ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000004c1', 'x', '1980-01-01', 'y', 'z', 'ok');
select purge_former_crew_personal_data(interval '12 months');
do $$ begin
  if (select count(*) from crew_profiles where user_id = '00000000-0000-0000-0000-0000000004c1') <> 1 then raise exception 'FAIL: purged too early'; end if;
end $$;
update vessel_members set left_at = now() - interval '13 months' where user_id = '00000000-0000-0000-0000-0000000004c1';
select purge_former_crew_personal_data(interval '12 months');
do $$ begin
  if (select count(*) from crew_profiles where user_id = '00000000-0000-0000-0000-0000000004c1') <> 0 then raise exception 'FAIL: not purged after 12 months'; end if;
end $$;
-- a leaver loses access at once
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000004c1';
do $$ begin
  if (select count(*) from maintenance_check_records) <> 0 then raise exception 'FAIL: leaver still has access'; end if;
end $$;
reset role;
\echo ALL CREW, GUARD AND CHECK TESTS PASSED
