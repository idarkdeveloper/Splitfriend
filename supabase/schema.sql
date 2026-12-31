-- Splitfriend database schema and access rules (applied to the Supabase project as migration "splitfriend_schema").

-- People: a signed-up user's own row (user_id = created_by) or a placeholder friend someone created.
-- A placeholder becomes a real user when that friend redeems its invite code.
create table public.people (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 80),
  user_id uuid references auth.users (id) on delete set null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  invite_code text unique,
  created_at timestamptz not null default now()
);
create index people_user_id_idx on public.people (user_id);
create index people_created_by_idx on public.people (created_by);

create table public.groups (
  id uuid primary key,
  name text not null default '',
  emoji text not null default '👥',
  direct boolean not null default false,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index groups_created_by_idx on public.groups (created_by);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  primary key (group_id, person_id)
);
create index group_members_person_idx on public.group_members (person_id);

create table public.entries (
  id uuid primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  kind text not null check (kind in ('expense', 'payment')),
  description text not null default '',
  amount bigint not null check (amount > 0),
  paid_by uuid not null,
  splits jsonb not null,
  date date not null,
  category text,
  split_type text,
  inputs jsonb,
  note text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index entries_group_idx on public.entries (group_id);
create index entries_created_by_idx on public.entries (created_by);

-- Access helper kept out of the API-exposed schema. Security definer so policies do not recurse.
create schema if not exists private;
create function private.can_access(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members gm
    join public.people p on p.id = gm.person_id
    where gm.group_id = gid and p.user_id = (select auth.uid())
  ) or exists (
    select 1 from public.groups g where g.id = gid and g.created_by = (select auth.uid())
  )
$$;
revoke all on function private.can_access(uuid) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.can_access(uuid) to authenticated;

alter table public.people enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.entries enable row level security;

revoke all on public.people, public.groups, public.group_members, public.entries from anon, authenticated;
grant select, delete on public.people to authenticated;
grant insert (id, name, user_id) on public.people to authenticated;
-- user_id can only change through redeem_invite(), never by a direct update.
grant update (name, invite_code) on public.people to authenticated;
grant select, insert, update, delete on public.groups, public.group_members, public.entries to authenticated;

create policy people_select on public.people for select to authenticated using (
  created_by = (select auth.uid())
  or user_id = (select auth.uid())
  or exists (select 1 from public.group_members gm where gm.person_id = people.id and private.can_access(gm.group_id))
);
create policy people_insert on public.people for insert to authenticated with check (
  created_by = (select auth.uid()) and (user_id is null or user_id = (select auth.uid()))
);
create policy people_update on public.people for update to authenticated
  using (created_by = (select auth.uid()) or user_id = (select auth.uid()))
  with check (created_by = (select auth.uid()) or user_id = (select auth.uid()));
create policy people_delete on public.people for delete to authenticated using (created_by = (select auth.uid()));

create policy groups_select on public.groups for select to authenticated using (private.can_access(id));
create policy groups_insert on public.groups for insert to authenticated with check (created_by = (select auth.uid()));
create policy groups_update on public.groups for update to authenticated using (private.can_access(id)) with check (private.can_access(id));
create policy groups_delete on public.groups for delete to authenticated using (private.can_access(id));

create policy members_all on public.group_members for all to authenticated
  using (private.can_access(group_id)) with check (private.can_access(group_id));

create policy entries_all on public.entries for all to authenticated
  using (private.can_access(group_id)) with check (private.can_access(group_id));

-- A friend who received an invite code becomes that person everywhere it is used.
create function public.redeem_invite(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in';
  end if;
  update public.people
     set user_id = (select auth.uid()), invite_code = null
   where invite_code = upper(trim(code))
     and user_id is null
     and created_by <> (select auth.uid())
  returning id into pid;
  if pid is null then
    raise exception 'That invite code was not found or has already been used';
  end if;
  return pid;
end
$$;
revoke all on function public.redeem_invite(text) from public, anon;
grant execute on function public.redeem_invite(text) to authenticated;

-- ---------- Repeating expenses, several payers, receipt photos, comments ----------
alter table public.entries
  add column if not exists repeat text check (repeat in ('weekly', 'monthly')),
  add column if not exists payers jsonb,
  add column if not exists receipt text,
  add column if not exists comments jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 2097152, array['image/jpeg'])
on conflict (id) do nothing;

create policy receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts');

-- A photo can be read by whoever uploaded it and by anyone who can see the expense it is attached to
-- (row level security on entries already limits that to members of the group).
create policy receipts_select on storage.objects for select to authenticated
  using (
    bucket_id = 'receipts'
    and (owner_id = (select auth.uid())::text or exists (select 1 from public.entries e where e.receipt = name))
  );

create policy receipts_delete on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and owner_id = (select auth.uid())::text);

-- 2.6: itemised splits, expenses paid in another currency, shared group notes
alter table public.entries add column if not exists items jsonb, add column if not exists fx jsonb;
alter table public.groups add column if not exists note text check (note is null or char_length(note) <= 2000);

-- 2.7: per-group choice between simplified and exact debts (null means simplified)
alter table public.groups add column if not exists simplify boolean;

-- 2.8: a code that lets anyone join a whole group
alter table public.groups add column if not exists invite_code text unique;

create or replace function public.join_group(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  gid uuid;
  me uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in';
  end if;
  select g.id into gid from public.groups g where g.invite_code = upper(trim(code)) and not g.direct;
  if gid is null then
    raise exception 'That invite code was not found or has already been used';
  end if;
  select p.id into me from public.people p
   where p.user_id = (select auth.uid()) and p.created_by = (select auth.uid())
   order by p.created_at limit 1;
  if me is null then
    raise exception 'Your account is still being set up. Try again in a moment.';
  end if;
  if not exists (
    select 1 from public.group_members gm join public.people p on p.id = gm.person_id
     where gm.group_id = gid and p.user_id = (select auth.uid())
  ) then
    insert into public.group_members (group_id, person_id) values (gid, me);
  end if;
  return gid;
end
$$;
revoke all on function public.join_group(text) from public, anon;
grant execute on function public.join_group(text) to authenticated;

-- 3.0: one currency per group, restorable group deletion, and joining as a member who was added by name
alter table public.groups
  add column if not exists currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  add column if not exists deleted_at date;

-- What a group code leads to: the group's name and the members nobody has claimed yet.
create or replace function public.group_invite(code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  gid uuid;
  gname text;
begin
  if (select auth.uid()) is null then raise exception 'Not signed in'; end if;
  select g.id, g.name into gid, gname from public.groups g
   where g.invite_code = upper(trim(code)) and not g.direct and g.deleted_at is null;
  if gid is null then raise exception 'That invite code was not found or has already been used'; end if;
  return jsonb_build_object(
    'name', gname,
    'member', exists (select 1 from public.group_members m join public.people p on p.id = m.person_id
                       where m.group_id = gid and p.user_id = (select auth.uid())),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name)
                          from public.group_members m join public.people p on p.id = m.person_id
                         where m.group_id = gid and p.user_id is null and p.created_by <> (select auth.uid())), '[]'::jsonb));
end
$$;

-- Join a group by its code, either as someone new (person null) or as a member who was added by name.
create or replace function public.join_group_as(code text, person uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  gid uuid;
  me uuid;
  uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select g.id into gid from public.groups g
   where g.invite_code = upper(trim(code)) and not g.direct and g.deleted_at is null;
  if gid is null then raise exception 'That invite code was not found or has already been used'; end if;
  if exists (select 1 from public.group_members m join public.people p on p.id = m.person_id
              where m.group_id = gid and p.user_id = uid) then
    return gid;
  end if;
  select p.id into me from public.people p where p.user_id = uid and p.created_by = uid order by p.created_at limit 1;
  if me is null then raise exception 'Your account is still being set up. Try again in a moment.'; end if;

  if person is null then
    insert into public.group_members (group_id, person_id) values (gid, me);
    return gid;
  end if;

  perform 1 from public.people p join public.group_members m on m.person_id = p.id
    where p.id = person and m.group_id = gid and p.user_id is null and p.created_by <> uid for update of p;
  if not found then raise exception 'Someone has already joined as that person'; end if;

  if not exists (select 1 from public.group_members m where m.person_id = person and m.group_id <> gid) then
    -- Only known in this group: that person simply becomes this user.
    update public.people set user_id = uid, invite_code = null where id = person;
  else
    -- Also used in other groups, which this code must not open: hand over this group's records only.
    insert into public.group_members (group_id, person_id) values (gid, me);
    update public.entries e set
      paid_by = case when e.paid_by = person then me else e.paid_by end,
      splits = replace(e.splits::text, person::text, me::text)::jsonb,
      inputs = replace(e.inputs::text, person::text, me::text)::jsonb,
      payers = replace(e.payers::text, person::text, me::text)::jsonb,
      items = replace(e.items::text, person::text, me::text)::jsonb,
      comments = replace(e.comments::text, person::text, me::text)::jsonb,
      updated_at = now()
    where e.group_id = gid;
    delete from public.group_members where group_id = gid and person_id = person;
  end if;
  return gid;
end
$$;

-- Older app versions still call this one: it must not let anyone into a deleted group.
create or replace function public.join_group(code text) returns uuid
language sql security definer set search_path = '' as $$ select public.join_group_as(code, null) $$;

revoke all on function public.group_invite(text), public.join_group_as(text, uuid), public.join_group(text) from public, anon;
grant execute on function public.group_invite(text), public.join_group_as(text, uuid), public.join_group(text) to authenticated;

-- 3.1: payment details and a usual split per group
-- How friends can pay this person, shown to people who share a group with them.
alter table public.people add column if not exists pay_info text check (pay_info is null or char_length(pay_info) <= 200);
grant insert (pay_info), update (pay_info) on public.people to authenticated;

-- The split a group normally uses: {type, who, inputs}.
alter table public.groups add column if not exists default_split jsonb;

create or replace function public.join_group_as(code text, person uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  gid uuid;
  me uuid;
  uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select g.id into gid from public.groups g
   where g.invite_code = upper(trim(code)) and not g.direct and g.deleted_at is null;
  if gid is null then raise exception 'That invite code was not found or has already been used'; end if;
  if exists (select 1 from public.group_members m join public.people p on p.id = m.person_id
              where m.group_id = gid and p.user_id = uid) then
    return gid;
  end if;
  select p.id into me from public.people p where p.user_id = uid and p.created_by = uid order by p.created_at limit 1;
  if me is null then raise exception 'Your account is still being set up. Try again in a moment.'; end if;

  if person is null then
    insert into public.group_members (group_id, person_id) values (gid, me);
    return gid;
  end if;

  perform 1 from public.people p join public.group_members m on m.person_id = p.id
    where p.id = person and m.group_id = gid and p.user_id is null and p.created_by <> uid for update of p;
  if not found then raise exception 'Someone has already joined as that person'; end if;

  if not exists (select 1 from public.group_members m where m.person_id = person and m.group_id <> gid) then
    -- Only known in this group: that person simply becomes this user.
    update public.people set user_id = uid, invite_code = null where id = person;
  else
    -- Also used in other groups, which this code must not open: hand over this group's records only.
    insert into public.group_members (group_id, person_id) values (gid, me);
    update public.groups set default_split = replace(default_split::text, person::text, me::text)::jsonb where id = gid;
    update public.entries e set
      paid_by = case when e.paid_by = person then me else e.paid_by end,
      splits = replace(e.splits::text, person::text, me::text)::jsonb,
      inputs = replace(e.inputs::text, person::text, me::text)::jsonb,
      payers = replace(e.payers::text, person::text, me::text)::jsonb,
      items = replace(e.items::text, person::text, me::text)::jsonb,
      comments = replace(e.comments::text, person::text, me::text)::jsonb,
      updated_at = now()
    where e.group_id = gid;
    delete from public.group_members where group_id = gid and person_id = person;
  end if;
  return gid;
end
$$;

-- 3.1: only you can set your own payment details
-- Payment details steer real money, so only the person themselves may set or change them,
-- not whoever first added them by name (who may otherwise edit that row).
create or replace function private.own_pay_info() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.user_id is distinct from (select auth.uid()) then
    new.pay_info := case when tg_op = 'UPDATE' then old.pay_info else null end;
  end if;
  return new;
end
$$;
drop trigger if exists own_pay_info on public.people;
create trigger own_pay_info before insert or update of pay_info on public.people
  for each row execute function private.own_pay_info();

-- 3.2: change history for expenses, and leaving a group
-- Who added, changed or deleted each expense and payment. Written only by the database itself.
create table public.entry_history (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  entry_id uuid not null,
  action text not null check (action in ('add', 'change', 'delete')),
  by_user uuid,
  at timestamptz not null default now(),
  before jsonb,
  after jsonb
);
create index entry_history_group_idx on public.entry_history (group_id, at desc);
create index entry_history_entry_idx on public.entry_history (entry_id);
alter table public.entry_history enable row level security;
revoke all on public.entry_history from anon, authenticated;
grant select on public.entry_history to authenticated;
create policy history_select on public.entry_history for select to authenticated using (private.can_access(group_id));

create function private.log_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  gid uuid := case when tg_op = 'DELETE' then old.group_id else new.group_id end;
begin
  -- Joining or leaving re-labels a person's records; that is not an edit.
  if coalesce(current_setting('splitfriend.quiet', true), '') = 'on' then return null; end if;
  -- Comments and the like are not part of the record.
  if tg_op = 'UPDATE' and (old.description, old.amount, old.date, old.paid_by, old.splits, old.payers, old.category, old.group_id)
     is not distinct from (new.description, new.amount, new.date, new.paid_by, new.splits, new.payers, new.category, new.group_id) then
    return null;
  end if;
  -- When a whole group is erased its entries go with it, and there is nothing left to attach a record to.
  if not exists (select 1 from public.groups g where g.id = gid) then return null; end if;
  insert into public.entry_history (group_id, entry_id, action, by_user, before, after)
  values (gid, case when tg_op = 'DELETE' then old.id else new.id end,
          case tg_op when 'INSERT' then 'add' when 'UPDATE' then 'change' else 'delete' end,
          (select auth.uid()),
          case when tg_op = 'INSERT' then null else to_jsonb(old) end,
          case when tg_op = 'DELETE' then null else to_jsonb(new) end);
  delete from public.entry_history h where h.group_id = gid and h.at < now() - interval '90 days';
  return null;
end
$$;
revoke all on function private.log_entry() from public, anon, authenticated;
create trigger log_entry after insert or update or delete on public.entries
  for each row execute function private.log_entry();

-- Hands one person's records inside one group to another person row.
create function private.relabel(gid uuid, from_id uuid, to_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('splitfriend.quiet', 'on', true);
  update public.groups set default_split = replace(default_split::text, from_id::text, to_id::text)::jsonb where id = gid;
  update public.entries e set
    paid_by = case when e.paid_by = from_id then to_id else e.paid_by end,
    splits = replace(e.splits::text, from_id::text, to_id::text)::jsonb,
    inputs = replace(e.inputs::text, from_id::text, to_id::text)::jsonb,
    payers = replace(e.payers::text, from_id::text, to_id::text)::jsonb,
    items = replace(e.items::text, from_id::text, to_id::text)::jsonb,
    comments = replace(e.comments::text, from_id::text, to_id::text)::jsonb,
    updated_at = now()
  where e.group_id = gid;
  update public.entry_history h set
    before = replace(h.before::text, from_id::text, to_id::text)::jsonb,
    after = replace(h.after::text, from_id::text, to_id::text)::jsonb
  where h.group_id = gid;
  delete from public.group_members where group_id = gid and person_id = from_id;
  perform set_config('splitfriend.quiet', 'off', true);
end
$$;
revoke all on function private.relabel(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.join_group_as(code text, person uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  gid uuid;
  me uuid;
  uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select g.id into gid from public.groups g
   where g.invite_code = upper(trim(code)) and not g.direct and g.deleted_at is null;
  if gid is null then raise exception 'That invite code was not found or has already been used'; end if;
  if exists (select 1 from public.group_members m join public.people p on p.id = m.person_id
              where m.group_id = gid and p.user_id = uid) then
    return gid;
  end if;
  select p.id into me from public.people p where p.user_id = uid and p.created_by = uid order by p.created_at limit 1;
  if me is null then raise exception 'Your account is still being set up. Try again in a moment.'; end if;

  if person is null then
    insert into public.group_members (group_id, person_id) values (gid, me);
    return gid;
  end if;

  perform 1 from public.people p join public.group_members m on m.person_id = p.id
    where p.id = person and m.group_id = gid and p.user_id is null and p.created_by <> uid for update of p;
  if not found then raise exception 'Someone has already joined as that person'; end if;

  if not exists (select 1 from public.group_members m where m.person_id = person and m.group_id <> gid) then
    -- Only known in this group: that person simply becomes this user.
    update public.people set user_id = uid, invite_code = null where id = person;
  else
    -- Also used in other groups, which this code must not open: hand over this group's records only.
    insert into public.group_members (group_id, person_id) values (gid, me);
    perform private.relabel(gid, person, me);
  end if;
  return gid;
end
$$;

-- Leave a group. The records stay, under a plain name that is no longer linked to this user.
create function public.leave_group(gid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  owner uuid;
  p record;
  stand_in uuid;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select g.created_by into owner from public.groups g where g.id = gid and not g.direct;
  if owner is null then raise exception 'That group was not found'; end if;
  if owner = uid then raise exception 'You created this group, so you can delete it but not leave it.'; end if;
  for p in select q.* from public.people q join public.group_members m on m.person_id = q.id
            where m.group_id = gid and q.user_id = uid loop
    if p.created_by <> uid and not exists (select 1 from public.group_members m where m.person_id = p.id and m.group_id <> gid) then
      -- Added by name in this group only: goes back to being just a name. Payment details first, while it is still this user's row.
      update public.people set pay_info = null where id = p.id;
      update public.people set user_id = null where id = p.id;
    else
      stand_in := gen_random_uuid();
      insert into public.people (id, name, user_id, created_by) values (stand_in, p.name, null, owner);
      insert into public.group_members (group_id, person_id) values (gid, stand_in);
      perform private.relabel(gid, p.id, stand_in);
    end if;
  end loop;
end
$$;
revoke all on function public.leave_group(uuid) from public, anon;
grant execute on function public.leave_group(uuid) to authenticated;

-- 3.3: a fingerprint so phones download only when something changed
-- A short fingerprint of everything the caller can see. Phones ask for this often and
-- only download the data itself when it differs from last time. Runs as the caller, so row security applies.
create or replace function public.sync_mark() returns text
language sql stable security invoker set search_path = '' as $$
  select md5(
    coalesce((select string_agg(md5(t::text), '' order by t.id) from public.people t), '') || '/' ||
    coalesce((select string_agg(md5(t::text), '' order by t.id) from public.groups t), '') || '/' ||
    coalesce((select string_agg(md5(t::text), '' order by t.group_id, t.person_id) from public.group_members t), '') || '/' ||
    coalesce((select string_agg(md5(t::text), '' order by t.id) from public.entries t), ''))
$$;
revoke all on function public.sync_mark() from public, anon;
grant execute on function public.sync_mark() to authenticated;
