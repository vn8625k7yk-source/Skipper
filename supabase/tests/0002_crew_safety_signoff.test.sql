-- Run against a scratch database after both migrations (see supabase/tests/run.sh).
-- Any failed check raises an error and stops the script.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'), -- skipper
  ('00000000-0000-0000-0000-00000000000b'), -- deck crew
  ('00000000-0000-0000-0000-00000000000c'); -- engineer
insert into vessels (id, name) values ('10000000-0000-0000-0000-000000000001', 'Harvest Hope');
insert into vessel_members (vessel_id, user_id, role, display_name, phone) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'skipper', 'Skipper', '+447700900001'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'crew', 'Deckhand', '+447700900002'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'engineer', 'Engineer', '+447700900003');

set role authenticated;

-- skipper sets up documents and issues revision 1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into trips (id, vessel_id, number, started_at) values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 1, now());
insert into safety_documents (id, vessel_id, kind, title) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'induction', 'Vessel induction'),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'sop', 'SOP: Coming fast');
select issue_safety_revision('30000000-0000-0000-0000-000000000001', '{"items":["Muster point"]}');
select issue_safety_revision('30000000-0000-0000-0000-000000000002', '{"sections":["Stop the vessel"]}');

-- deck crew: cannot see trips, can see documents, must sign
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  if (select count(*) from trips) <> 0 then raise exception 'FAIL: deck crew can see trips'; end if;
  if (select count(*) from safety_documents) <> 2 then raise exception 'FAIL: deck crew cannot see documents'; end if;
  if (select count(*) from safety_outstanding) <> 2 then raise exception 'FAIL: expected 2 outstanding for deck crew'; end if;
end $$;

-- induction without "shown round by" is refused
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 1, 'Inducted');
  raise exception 'FAIL: induction accepted without inducted_by';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

insert into safety_acknowledgements (vessel_id, document_id, rev, statement, inducted_by)
values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 1, 'Inducted', '00000000-0000-0000-0000-00000000000a');
insert into safety_acknowledgements (vessel_id, document_id, rev, statement)
values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'I have read and understood this SOP (revision 1) and I am happy to work to it.');

do $$ begin
  if (select count(*) from safety_outstanding) <> 0 then raise exception 'FAIL: still outstanding after signing'; end if;
end $$;

-- signing for somebody else is refused
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement, user_id)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'x', '00000000-0000-0000-0000-00000000000c');
  raise exception 'FAIL: signed for someone else';
exception when insufficient_privilege or raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- signatures cannot be changed or deleted
update safety_acknowledgements set statement = 'changed';
delete from safety_acknowledgements;
do $$ begin
  if (select count(*) from safety_acknowledgements where statement <> 'changed') <> 2 then raise exception 'FAIL: signatures were changed or deleted'; end if;
end $$;

-- deck crew cannot issue revisions
do $$ begin
  perform issue_safety_revision('30000000-0000-0000-0000-000000000002', '{"sections":["x"]}');
  raise exception 'FAIL: deck crew issued a revision';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- skipper issues revision 2: deck crew must sign again, old signature is kept
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select issue_safety_revision('30000000-0000-0000-0000-000000000002', '{"sections":["Stop the vessel","Clear the after deck"]}', 'Added clear-deck step');
do $$ begin
  if (select count(*) from safety_outstanding where user_id = '00000000-0000-0000-0000-00000000000b') <> 1 then raise exception 'FAIL: new revision not outstanding'; end if;
  if (select last_signed_rev from safety_outstanding where user_id = '00000000-0000-0000-0000-00000000000b') <> 1 then raise exception 'FAIL: old signature lost'; end if;
  if (select count(*) from safety_acknowledgements) <> 2 then raise exception 'FAIL: skipper cannot see crew signatures'; end if;
end $$;

-- signing an old revision is refused
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'x');
  raise exception 'FAIL: signed an old revision';
exception when raise_exception or unique_violation then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- engineer sees only their own signatures, not the deckhand's
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  if (select count(*) from safety_acknowledgements) <> 0 then raise exception 'FAIL: engineer sees other crew signatures'; end if;
end $$;

reset role;
\echo ALL SAFETY SIGN-OFF CHECKS PASSED
