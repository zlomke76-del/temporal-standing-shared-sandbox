-- One-time migration. Review on the existing project before applying.
begin;
create table if not exists public.ts_examinations (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid() references auth.users(id),
 title text not null check(length(title) between 1 and 200), scope text not null default '', created_at timestamptz not null default now()
);
create table if not exists public.ts_members (
 examination_id uuid references public.ts_examinations(id) on delete cascade,
 email text not null check(email=lower(email)), created_at timestamptz not null default now(), primary key(examination_id,email)
);
alter table public.ts_examinations enable row level security;
alter table public.ts_members enable row level security;
revoke all on public.ts_examinations,public.ts_members from anon,authenticated;
grant select,insert on public.ts_examinations to authenticated;
grant select,insert,delete on public.ts_members to authenticated;
-- Private authorization helpers: no public RPC exposure, no arbitrary user parameter.
create schema if not exists ts_private;
revoke all on schema ts_private from public;
grant usage on schema ts_private to authenticated;
create or replace function ts_private.owns(exam uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ts_examinations e where e.id=exam and e.owner_id=auth.uid())
$$;
create or replace function ts_private.can_read(exam uuid) returns boolean language sql stable security definer set search_path='' as $$
 select ts_private.owns(exam) or exists(select 1 from public.ts_members m join auth.users u on lower(u.email)=m.email where m.examination_id=exam and u.id=auth.uid() and u.email_confirmed_at is not null)
$$;
create or replace function ts_private.path_exam(path text) returns uuid language sql immutable set search_path='' as $$
 select case when split_part(path,'/',1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(path,'/',1)::uuid else null end
$$;
revoke all on all functions in schema ts_private from public;
grant execute on all functions in schema ts_private to authenticated;
-- The one-time owner bootstrap is the already verified existing Tim account.
create policy ts_exam_create on public.ts_examinations for insert to authenticated with check(owner_id=auth.uid() and auth.uid()='a0daa598-fb37-4a67-9bad-01a7e3c015c4'::uuid);
create policy ts_exam_read on public.ts_examinations for select to authenticated using(ts_private.can_read(id));
create policy ts_member_read on public.ts_members for select to authenticated using(ts_private.owns(examination_id));
create policy ts_member_add on public.ts_members for insert to authenticated with check(ts_private.owns(examination_id));
create policy ts_member_remove on public.ts_members for delete to authenticated using(ts_private.owns(examination_id));
insert into storage.buckets(id,name,public) values('ts-shared-evidence','ts-shared-evidence',false) on conflict(id) do nothing;
do $$ begin if exists(select 1 from storage.buckets where id='ts-shared-evidence' and public) then raise exception 'Bucket must be private'; end if; end $$;
drop policy if exists ts_mcgill_read on storage.objects;
drop policy if exists ts_mcgill_insert on storage.objects;
drop policy if exists ts_guard_read on storage.objects;
drop policy if exists ts_guard_insert on storage.objects;
drop policy if exists ts_guard_update on storage.objects;
drop policy if exists ts_guard_delete on storage.objects;
create policy ts_exam_object_read on storage.objects for select to authenticated using(bucket_id='ts-shared-evidence' and ts_private.can_read(ts_private.path_exam(name)));
create policy ts_exam_object_insert on storage.objects for insert to authenticated with check(bucket_id='ts-shared-evidence' and ts_private.owns(ts_private.path_exam(name)));
-- CASE avoids requiring anonymous callers to execute private helpers; other buckets unaffected.
create policy ts_guard_read on storage.objects as restrictive for select to public using(case when bucket_id<>'ts-shared-evidence' then true when auth.uid() is null then false else ts_private.can_read(ts_private.path_exam(name)) end);
create policy ts_guard_insert on storage.objects as restrictive for insert to public with check(case when bucket_id<>'ts-shared-evidence' then true when auth.uid() is null then false else ts_private.owns(ts_private.path_exam(name)) end);
create policy ts_guard_update on storage.objects as restrictive for update to public using(bucket_id<>'ts-shared-evidence') with check(bucket_id<>'ts-shared-evidence');
create policy ts_guard_delete on storage.objects as restrictive for delete to public using(bucket_id<>'ts-shared-evidence');
commit;
