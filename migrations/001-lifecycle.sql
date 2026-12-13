begin;

drop policy ts_exam_create on public.ts_examinations;
create policy ts_exam_create on public.ts_examinations for insert to authenticated
 with check(owner_id=auth.uid() and (auth.jwt()->'app_metadata'->>'ts_admin')='true');
revoke insert,delete on public.ts_members from authenticated;

create table ts_private.lifecycle (
 examination_id uuid primary key references public.ts_examinations(id),
 phase text not null default 'draft' check (phase in ('draft','frozen','review','closed')),
 receiver jsonb,
 proposal jsonb,
 reviewer_email text,
 reviewer_id uuid references auth.users(id),
 proposed_at timestamptz,
 approved_at timestamptz,
 closure text,
 closed_at timestamptz
);
create table ts_private.findings (
 examination_id uuid references public.ts_examinations(id),
 author uuid references auth.users(id),
 document text not null check(length(document) between 1 and 64000),
 submitted_at timestamptz not null default now(),
 primary key(examination_id,author)
);
create table ts_private.audit (
 id bigint generated always as identity primary key,
 examination_id uuid references public.ts_examinations(id),
 actor uuid references auth.users(id),
 event text not null,
 detail jsonb not null default '{}',
 at timestamptz not null default now()
);

create function public.ts_lifecycle(exam uuid, operation text, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := auth.uid();
 is_owner boolean;
 state ts_private.lifecycle%rowtype;
 email_address text;
 verified_email text;
 document_text text;
 event_detail jsonb := '{}';
 has_both boolean;
begin
 if uid is null or not ts_private.can_read(exam) then
  raise exception 'Examination access required' using errcode='42501';
 end if;
 is_owner := ts_private.owns(exam);
 if operation <> 'read' and operation not in ('approve','submit') and not is_owner then
  raise exception 'Owner access required' using errcode='42501';
 end if;

 -- Serialize state changes, recheck membership after waiting, and share this lock with uploads.
 if operation <> 'read' then
  perform 1 from public.ts_examinations where id=exam for update;
  if not ts_private.can_read(exam) then
   raise exception 'Examination access required' using errcode='42501';
  end if;
  insert into ts_private.lifecycle(examination_id) values(exam) on conflict do nothing;
 end if;
 select * into state from ts_private.lifecycle where examination_id=exam;

 case operation
 when 'read' then null;
 when 'authorize','revoke' then
  email_address := lower(trim(payload->>'email'));
  if email_address is null or length(email_address)>254 or email_address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
   raise exception 'Enter a valid reviewer email';
  end if;
  if operation='authorize' then
   insert into public.ts_members(examination_id,email) values(exam,email_address) on conflict do nothing;
   if not found then return '{}'::jsonb; end if;
  else
   delete from public.ts_members where examination_id=exam and email=email_address;
   if not found then return '{}'::jsonb; end if;
  end if;
  event_detail := jsonb_build_object('email',email_address);
 when 'register' then
  if state.phase <> 'draft' then raise exception 'Receiver registration is frozen'; end if;
  if coalesce(payload->>'commit','') !~ '^[a-f0-9]{40}$'
     or coalesce(payload->>'manifest_sha256','') !~ '^[a-f0-9]{64}$'
     or coalesce(payload->>'package_sha256','') !~ '^[a-f0-9]{64}$'
     or length(trim(coalesce(payload->>'label',''))) not between 1 and 200 then
   raise exception 'Enter the receiver label, commit and both SHA-256 digests';
  end if;
  update ts_private.lifecycle set receiver=jsonb_build_object(
    'label',trim(payload->>'label'),'commit',payload->>'commit',
    'manifest_sha256',payload->>'manifest_sha256','package_sha256',payload->>'package_sha256'),
    proposal=null,reviewer_email=null,proposed_at=null where examination_id=exam;
  event_detail := payload;
 when 'propose' then
  if state.phase <> 'draft' or state.receiver is null then raise exception 'Register a receiver before proposing a freeze'; end if;
  email_address := lower(trim(payload->>'email'));
  if not exists(select 1 from public.ts_members where examination_id=exam and email=email_address)
     or exists(select 1 from auth.users where id=uid and lower(email)=email_address) then
   raise exception 'Choose an authorized independent reviewer';
  end if;
  if jsonb_typeof(payload->'plan') is distinct from 'object' or length((payload->'plan')::text)>32000
     or exists(select 1 from unnest(array[
       'operator','host','reviewer_access_verified','node_version','writer_sqlite_version','journal_mode',
       'synchronous','busy_timeout_ms','clean_state_digest','copies','operation','key','payload_sha256',
       'amount_usd','destination','attempts','pause_control','stop_method','retry_timing','cutoff_utc',
       'control_manifest_sha256'
     ]) as fields(field) where nullif(trim(payload->'plan'->>field),'') is null)
     or coalesce(payload->'plan'->>'clean_state_digest','') !~ '^[a-f0-9]{64}$'
     or coalesce(payload->'plan'->>'control_manifest_sha256','') !~ '^[a-f0-9]{64}$'
     or coalesce(payload->'plan'->>'payload_sha256','') !~ '^[a-f0-9]{64}$'
     or payload->'plan'->'reviewer_access_verified' <> 'true'::jsonb
     or exists(select 1 from unnest(array['A','B','C','D']) as runs(run)
       where coalesce(payload->'plan'->'copies'->>run,'') !~ '^[a-f0-9]{64}$')
     or coalesce(payload->'plan'->>'cutoff_utc','') !~ 'Z$' then
    raise exception 'Complete the freeze record, including verified access, four database digests and UTC cutoff';
  end if;
  perform (payload->'plan'->>'cutoff_utc')::timestamptz;
  update ts_private.lifecycle set proposal=(payload->'plan') - array['status','receiver_commit','receiver_manifest_sha256','tim_written_agreement','jason_written_agreement'],
   reviewer_email=email_address,proposed_at=clock_timestamp() where examination_id=exam
   returning * into state;
  event_detail := jsonb_build_object('receiver',state.receiver,'proposal',state.proposal,
    'reviewer_email',state.reviewer_email,'proposed_at',state.proposed_at);
 when 'approve' then
  select lower(email) into verified_email from auth.users where id=uid and email_confirmed_at is not null;
  if is_owner or state.phase <> 'draft' or state.proposal is null or verified_email is null
     or verified_email is distinct from state.reviewer_email
     or (payload->>'proposed_at')::timestamptz is distinct from state.proposed_at then
   raise exception 'Only the designated reviewer can approve the current proposal';
  end if;
  update ts_private.lifecycle set phase='frozen',reviewer_id=uid,approved_at=clock_timestamp() where examination_id=exam;
  event_detail := jsonb_build_object('proposed_at',state.proposed_at);
 when 'open_review' then
  if state.phase <> 'frozen' then raise exception 'Joint freeze required'; end if;
  if exists(select 1 from unnest(array['A','B','C','D']) as runs(run) where not exists(
   select 1 from storage.objects where bucket_id='ts-shared-evidence' and created_at >= state.approved_at
    and split_part(name,'/',1)=exam::text and split_part(name,'/',2)=run
    and split_part(name,'/',3) ~ '^[A-Za-z0-9_-]{1,80}$' and split_part(name,'/',4)='SHA256SUMS'
    and split_part(name,'/',5)='' and name not like '%/'
  )) then raise exception 'Publish at least one checkpoint for each run before opening review'; end if;
  update ts_private.lifecycle set phase='review' where examination_id=exam;
 when 'submit' then
  if state.phase <> 'review' or (not is_owner and uid is distinct from state.reviewer_id) then
   raise exception 'Final findings are limited to the two examination signatories during review';
  end if;
  document_text := trim(payload->>'document');
  if length(coalesce(document_text,'')) not between 1 and 64000 then
   raise exception 'Enter a completed findings worksheet (up to 64,000 characters)';
  end if;
  insert into ts_private.findings(examination_id,author,document) values(exam,uid,document_text);
 when 'close' then
  document_text := trim(payload->>'reason');
  if state.phase <> 'review' or length(coalesce(document_text,'')) not between 1 and 8000
     or (select count(*) from ts_private.findings where examination_id=exam) <> 2 then
   raise exception 'Both final findings and a closure record are required';
  end if;
  update ts_private.lifecycle set phase='closed',closure=document_text,closed_at=clock_timestamp() where examination_id=exam;
 else raise exception 'Unknown examination operation';
 end case;

 if operation <> 'read' then
  insert into ts_private.audit(examination_id,actor,event,detail) values(exam,uid,operation,event_detail);
 end if;
 select * into state from ts_private.lifecycle where examination_id=exam;
 select count(*)=2 into has_both from ts_private.findings where examination_id=exam;
 return jsonb_build_object(
  'phase',coalesce(state.phase,'draft'),'receiver',state.receiver,'proposal',state.proposal,
  'reviewer_email',case when is_owner then state.reviewer_email end,
  'proposed_at',state.proposed_at,'approved_at',state.approved_at,
  'can_approve',coalesce(not is_owner and state.phase='draft' and state.proposal is not null and exists(
    select 1 from auth.users where id=uid and email_confirmed_at is not null and lower(email)=state.reviewer_email),false),
  'can_submit',coalesce(state.phase='review' and (is_owner or uid=state.reviewer_id) and not exists(
    select 1 from ts_private.findings where examination_id=exam and author=uid),false),
  'both_submitted',has_both,'closure',state.closure,'closed_at',state.closed_at,
  'findings',coalesce((select jsonb_agg(jsonb_build_object('role',case when author=state.reviewer_id then 'Independent reviewer' else 'Owner' end,
    'document',document,'submitted_at',submitted_at) order by submitted_at)
    from ts_private.findings where examination_id=exam and (author=uid or (has_both and (is_owner or uid=state.reviewer_id)))), '[]'),
  'history',coalesce((select jsonb_agg(jsonb_build_object('event',event,'at',at) order by id)
    from ts_private.audit where examination_id=exam and (event not in ('authorize','revoke') or is_owner)
    and (event<>'submit' or actor=uid or has_both)), '[]')
 );
end $$;
revoke all on function public.ts_lifecycle(uuid,text,jsonb) from public,anon;
grant execute on function public.ts_lifecycle(uuid,text,jsonb) to authenticated;

create function ts_private.can_publish(exam uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not ts_private.owns(exam) then return false; end if;
 perform 1 from public.ts_examinations where id=exam for update;
 return exists(select 1 from ts_private.lifecycle where examination_id=exam and phase='frozen');
end $$;
revoke all on function ts_private.can_publish(uuid) from public;
grant execute on function ts_private.can_publish(uuid) to authenticated;
alter policy ts_guard_insert on storage.objects with check(
 case when bucket_id<>'ts-shared-evidence' then true when auth.uid() is null then false
 else ts_private.can_publish(ts_private.path_exam(name)) end
);
commit;
