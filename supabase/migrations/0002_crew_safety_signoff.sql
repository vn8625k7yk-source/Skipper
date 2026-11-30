-- Phase 1: crew logins, vessel induction and signed risk assessments / SOPs.
--
-- The skipper shares one join link in the crew WhatsApp group (no texts, no cost).
-- Each crew member opens it on their own phone, which signs in anonymously and is
-- remembered, types their name, does the induction and signs. The skipper then
-- approves them and sets their role. Deck crew see only
-- the safety documents; engineers also get maintenance; skippers and owners see
-- everything. Each signature records who, when, which document and which
-- revision. Signatures can never be edited or deleted, so they stand as the
-- owner's record. Issuing a new revision asks everyone to sign again.

-- 'crew' in member_role means deck crew.
alter table vessel_members add column job_title text;      -- Mate, Deckhand, Cook...
alter table vessel_members add column status text not null default 'approved' check (status in ('pending', 'approved'));
alter table vessel_members add column asked_role member_role;  -- what they said when joining; the skipper decides
alter table vessel_members add column added_at timestamptz not null default now();

-- ---------- join link (shared by WhatsApp) ----------
create table vessel_join_links (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  vessel_id uuid not null references vessels(id) on delete cascade,
  active boolean not null default true,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index one_active_link_per_vessel on vessel_join_links (vessel_id) where active;
alter table vessel_join_links enable row level security;
create policy "skippers read join links" on vessel_join_links for select
  using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- Make a new join link; the old one stops working.
create or replace function new_join_link(v uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not is_member(v, array['owner','skipper']::member_role[]) then raise exception 'Only skippers and owners can make join links'; end if;
  update vessel_join_links set active = false where vessel_id = v and active;
  insert into vessel_join_links (vessel_id) values (v) returning token into t;
  return t;
end $$;

-- Called from the phone after it signs in (anonymous sign-in is fine). Joins as deck crew, pending approval.
create or replace function join_vessel(link text, full_name text, job text default null, wants member_role default 'crew')
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if coalesce(trim(full_name), '') = '' then raise exception 'Enter your name'; end if;
  select vessel_id into v from vessel_join_links where token = link and active;
  if v is null then raise exception 'This join link is not valid any more. Ask the skipper for the latest one.'; end if;
  insert into vessel_members (vessel_id, user_id, role, display_name, job_title, status, asked_role)
  values (v, auth.uid(), 'crew', trim(full_name), job, 'pending', case when wants in ('crew','engineer') then wants else 'crew' end)
  on conflict (vessel_id, user_id) do update set display_name = excluded.display_name, job_title = excluded.job_title;
  return v;
end $$;

-- Skipper confirms who a new joiner is and sets their role.
create or replace function approve_member(v uuid, member uuid, new_role member_role)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_member(v, array['owner','skipper']::member_role[]) then raise exception 'Only skippers and owners can approve crew'; end if;
  if new_role not in ('crew', 'engineer', 'skipper') then raise exception 'Owners are added separately'; end if;
  update vessel_members set status = 'approved', role = new_role where vessel_id = v and user_id = member;
  if not found then raise exception 'Not a member of this vessel'; end if;
end $$;

-- ---------- tighten trip data: deck crew and engineers do not see fishing or money ----------
drop policy "members read trips" on trips;
drop policy "members read tows" on tows;
drop policy "members read positions" on positions;
create policy "skippers read trips" on trips for select
  using (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers read tows" on tows for select
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers read positions" on positions for select
  using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- ---------- documents ----------
create type safety_doc_kind as enum ('induction', 'risk_assessment', 'sop');

create table safety_documents (
  id uuid primary key default gen_random_uuid(),
  vessel_id uuid not null references vessels(id) on delete cascade,
  kind safety_doc_kind not null,
  title text not null,
  sort_order smallint not null default 0,
  current_rev integer not null default 0,     -- 0 = drafted, not yet issued
  required_roles member_role[] not null default array['skipper','engineer','crew']::member_role[],
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index safety_documents_vessel on safety_documents (vessel_id, sort_order);

-- Every issued revision is kept, so a signature always points at the exact words signed.
create table safety_document_revisions (
  document_id uuid not null references safety_documents(id) on delete cascade,
  rev integer not null check (rev > 0),
  body jsonb not null,                       -- induction: {"items": [...]}, others: {"sections": [...]}
  issued_at timestamptz not null default now(),
  issued_by uuid references auth.users(id) default auth.uid(),
  change_note text,
  primary key (document_id, rev)
);

create table safety_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  vessel_id uuid not null references vessels(id) on delete cascade,
  document_id uuid not null,
  rev integer not null,
  user_id uuid not null references auth.users(id) default auth.uid(),
  signed_at timestamptz not null default now(),
  statement text not null,                   -- the exact words ticked
  typed_name text not null,                  -- the name typed as the signature
  inducted_by uuid references auth.users(id),-- induction only: who showed them round
  user_agent text,
  foreign key (document_id, rev) references safety_document_revisions(document_id, rev),
  unique (document_id, rev, user_id)
);
create index safety_ack_user on safety_acknowledgements (user_id, document_id);

-- Issue a new revision: stores the words and bumps current_rev, which makes everyone sign again.
create or replace function issue_safety_revision(doc uuid, new_body jsonb, note text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v uuid; r integer;
begin
  select vessel_id, current_rev + 1 into v, r from safety_documents where id = doc for update;
  if v is null then raise exception 'Document not found'; end if;
  if not is_member(v, array['owner','skipper']::member_role[]) then raise exception 'Only skippers and owners can issue revisions'; end if;
  insert into safety_document_revisions (document_id, rev, body, change_note) values (doc, r, new_body, note);
  update safety_documents set current_rev = r where id = doc;
  return r;
end $$;

-- Signatures must be for the current revision, by the signer, on a vessel they belong to.
create or replace function safety_ack_check() returns trigger language plpgsql security definer set search_path = public as $$
declare d safety_documents;
begin
  select * into d from safety_documents where id = new.document_id;
  if d.id is null or d.vessel_id <> new.vessel_id then raise exception 'Document does not belong to this vessel'; end if;
  if new.rev <> d.current_rev then raise exception 'This is not the current revision; reload and sign revision %', d.current_rev; end if;
  if new.user_id <> auth.uid() then raise exception 'You can only sign for yourself'; end if;
  if d.kind = 'induction' and new.inducted_by is null then raise exception 'Induction needs the name of who showed you round'; end if;
  -- same rule as nameMatches() in src/safety: case and extra spaces ignored
  if lower(regexp_replace(trim(new.typed_name), '\s+', ' ', 'g')) is distinct from
     lower(regexp_replace(trim((select display_name from vessel_members where vessel_id = new.vessel_id and user_id = new.user_id)), '\s+', ' ', 'g')) then
    raise exception 'Type your name exactly as you joined to sign';
  end if;
  new.signed_at := now();
  return new;
end $$;
create trigger safety_ack_check before insert on safety_acknowledgements for each row execute function safety_ack_check();

-- What each member still has to sign (current revision not signed).
create or replace view safety_outstanding with (security_invoker = true) as
select m.vessel_id, m.user_id, m.display_name, m.role, d.id as document_id, d.title, d.kind, d.current_rev,
       (select max(a.rev) from safety_acknowledgements a where a.document_id = d.id and a.user_id = m.user_id) as last_signed_rev
from vessel_members m
join safety_documents d on d.vessel_id = m.vessel_id and not d.archived and d.current_rev > 0 and m.role = any(d.required_roles)
where not exists (select 1 from safety_acknowledgements a where a.document_id = d.id and a.rev = d.current_rev and a.user_id = m.user_id)
  -- crew see their own list; skippers and owners see the whole crew
  and (m.user_id = auth.uid() or is_member(m.vessel_id, array['owner','skipper']::member_role[]));

-- ---------- row-level security ----------
alter table safety_documents enable row level security;
alter table safety_document_revisions enable row level security;
alter table safety_acknowledgements enable row level security;

create policy "members read documents" on safety_documents for select using (is_member(vessel_id));
create policy "skippers manage documents" on safety_documents for all
  using (is_member(vessel_id, array['owner','skipper']::member_role[]))
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));

create policy "members read revisions" on safety_document_revisions for select
  using (exists (select 1 from safety_documents d where d.id = document_id and is_member(d.vessel_id)));
-- revisions are written only through issue_safety_revision()

-- Crew see their own signatures; skippers and owners see everyone's on their vessel.
create policy "read own or as skipper" on safety_acknowledgements for select
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "members sign for themselves" on safety_acknowledgements for insert
  with check (user_id = auth.uid() and is_member(vessel_id));
-- no update or delete policy: signatures are permanent
