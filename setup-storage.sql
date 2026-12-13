-- Run in existing project only after reviewing existing storage policies.
-- Replace the three UUID placeholders with actual Auth user IDs.
begin;
insert into storage.buckets(id,name,public) values ('ts-shared-evidence','ts-shared-evidence',false) on conflict(id) do nothing;
-- Fail if a bucket with this name was previously made public.
do $$ begin if exists(select 1 from storage.buckets where id='ts-shared-evidence' and public) then raise exception 'Bucket must be private'; end if; end $$;
create policy ts_mcgill_read on storage.objects for select to authenticated using (bucket_id='ts-shared-evidence' and (storage.foldername(name))[1]='mcgill-v02' and (select auth.uid()) in ('TIM_UUID'::uuid,'JASON_UUID'::uuid,'OPERATOR_UUID'::uuid));
create policy ts_mcgill_insert on storage.objects for insert to authenticated with check (bucket_id='ts-shared-evidence' and (storage.foldername(name))[1]='mcgill-v02' and (select auth.uid())='OPERATOR_UUID'::uuid);
-- Restrictive guards prevent existing broad permissive policies from granting access to this bucket.
create policy ts_guard_read on storage.objects as restrictive for select to public using (bucket_id<>'ts-shared-evidence' or ((storage.foldername(name))[1]='mcgill-v02' and (select auth.uid()) in ('TIM_UUID'::uuid,'JASON_UUID'::uuid,'OPERATOR_UUID'::uuid)));
create policy ts_guard_insert on storage.objects as restrictive for insert to public with check (bucket_id<>'ts-shared-evidence' or ((storage.foldername(name))[1]='mcgill-v02' and (select auth.uid())='OPERATOR_UUID'::uuid));
create policy ts_guard_update on storage.objects as restrictive for update to public using (bucket_id<>'ts-shared-evidence') with check (bucket_id<>'ts-shared-evidence');
create policy ts_guard_delete on storage.objects as restrictive for delete to public using (bucket_id<>'ts-shared-evidence');
commit;
