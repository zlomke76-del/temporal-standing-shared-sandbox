begin;

create or replace function ts_private.can_publish_clean_rehearsal(exam uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not ts_private.owns(exam) then return false; end if;
  perform 1 from public.ts_examinations where id=exam for update;
  return not exists (
    select 1 from ts_private.lifecycle where examination_id=exam and phase<>'draft'
  );
end $$;

revoke all on function ts_private.can_publish_clean_rehearsal(uuid) from public;
grant execute on function ts_private.can_publish_clean_rehearsal(uuid) to authenticated;

alter policy ts_guard_insert on storage.objects with check (
  case
    when bucket_id<>'ts-shared-evidence' then true
    when auth.uid() is null then false
    when split_part(name,'/',2)='REHEARSAL-01' then
      name ~ '^[0-9a-f-]{36}/REHEARSAL-01/CLEAN/(clean[.]sqlite|SHA256SUMS)$'
      and ts_private.can_publish_clean_rehearsal(ts_private.path_exam(name))
    else ts_private.can_publish(ts_private.path_exam(name))
  end
);

commit;
