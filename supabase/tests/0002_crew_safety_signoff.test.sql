-- Run against a scratch database after all migrations (see supabase/tests/run.sh).
-- Any failed check raises an error and stops the script.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'), -- skipper
  ('00000000-0000-0000-0000-00000000000b'), -- new deckhand, joins from the WhatsApp link
  ('00000000-0000-0000-0000-00000000000c'), -- engineer
  ('00000000-0000-0000-0000-00000000000d'); -- stranger with an old link
insert into vessels (id, name) values ('10000000-0000-0000-0000-000000000001', 'Harvest Hope');
insert into vessel_members (vessel_id, user_id, role, display_name) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'skipper', 'Iain Mackay'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'engineer', 'Sam Engineer');

set role authenticated;

-- ---------- skipper: documents, revision 1, join link ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into trips (id, vessel_id, number, started_at) values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 1, now());
insert into safety_documents (id, vessel_id, kind, title) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'induction', 'Vessel induction'),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'sop', 'SOP: Coming fast');
select issue_safety_revision('30000000-0000-0000-0000-000000000001', '{"items":["Muster point"]}');
select issue_safety_revision('30000000-0000-0000-0000-000000000002', '{"sections":["Stop the vessel"]}');
select new_join_link('10000000-0000-0000-0000-000000000001') as old_link \gset
select new_join_link('10000000-0000-0000-0000-000000000001') as link \gset
set t.old_link = :'old_link';

-- ---------- an old link no longer works ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
do $$ begin
  perform join_vessel(current_setting('t.old_link'), 'Someone');
  raise exception 'FAIL: old link still works';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- ---------- deckhand joins from the WhatsApp link, asking to be engineer ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select join_vessel(:'link', 'Jamie  Ross', 'Deckhand', 'engineer');
do $$ begin
  if (select role::text || '/' || status from vessel_members where user_id = auth.uid()) <> 'crew/pending' then raise exception 'FAIL: joiner should be pending deck crew'; end if;
  if (select count(*) from trips) <> 0 then raise exception 'FAIL: deck crew can see trips'; end if;
  if (select count(*) from safety_documents) <> 2 then raise exception 'FAIL: deck crew cannot see documents'; end if;
  if (select count(*) from safety_outstanding) <> 2 then raise exception 'FAIL: expected 2 outstanding for the joiner'; end if;
end $$;

-- deck crew cannot make join links or approve themselves
do $$ begin
  perform approve_member('10000000-0000-0000-0000-000000000001', auth.uid(), 'skipper');
  raise exception 'FAIL: crew approved themselves';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- induction without "shown round by" is refused
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 1, 'Inducted', 'Jamie Ross');
  raise exception 'FAIL: induction accepted without inducted_by';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- the typed name must match the name they joined with
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'x', 'J R');
  raise exception 'FAIL: wrong typed name accepted';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
end $$;

insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name, inducted_by)
values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 1, 'Inducted', 'jamie ross', '00000000-0000-0000-0000-00000000000a');
insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name)
values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'I have read and understood this SOP (revision 1) and I am happy to work to it.', ' Jamie Ross ');

do $$ begin
  if (select count(*) from safety_outstanding) <> 0 then raise exception 'FAIL: still outstanding after signing'; end if;
end $$;

-- signing for somebody else is refused
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name, user_id)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'x', 'Sam Engineer', '00000000-0000-0000-0000-00000000000c');
  raise exception 'FAIL: signed for someone else';
exception when insufficient_privilege or raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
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
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- ---------- skipper approves the joiner as deck crew and issues revision 2 ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  if (select asked_role from vessel_members where user_id = '00000000-0000-0000-0000-00000000000b') <> 'engineer' then raise exception 'FAIL: asked role not kept'; end if;
end $$;
select approve_member('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'crew');
select issue_safety_revision('30000000-0000-0000-0000-000000000002', '{"sections":["Stop the vessel","Clear the after deck"]}', 'Added clear-deck step');
do $$ begin
  if (select status from vessel_members where user_id = '00000000-0000-0000-0000-00000000000b') <> 'approved' then raise exception 'FAIL: not approved'; end if;
  if (select count(*) from safety_outstanding where user_id = '00000000-0000-0000-0000-00000000000b') <> 1 then raise exception 'FAIL: new revision not outstanding'; end if;
  if (select last_signed_rev from safety_outstanding where user_id = '00000000-0000-0000-0000-00000000000b') <> 1 then raise exception 'FAIL: old signature lost'; end if;
  if (select count(*) from safety_acknowledgements) <> 2 then raise exception 'FAIL: skipper cannot see crew signatures'; end if;
end $$;

-- signing an old revision is refused
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  insert into safety_acknowledgements (vessel_id, document_id, rev, statement, typed_name)
  values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 1, 'x', 'Jamie Ross');
  raise exception 'FAIL: signed an old revision';
exception when raise_exception or unique_violation then if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- engineer sees only their own signatures, not the deckhand's
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  if (select count(*) from safety_acknowledgements) <> 0 then raise exception 'FAIL: engineer sees other crew signatures'; end if;
end $$;

reset role;
\echo ALL SAFETY SIGN-OFF CHECKS PASSED
