-- Private bucket for voice clips. A clip is served only to its speaker and to
-- people checking the same word.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recordings', 'recordings', false, 300000, array['audio/webm', 'audio/mp4', 'audio/ogg'])
on conflict (id) do nothing;

create policy "speakers upload to their own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "participants listen" on storage.objects for select to authenticated
  using (bucket_id = 'recordings' and public.may_hear(name));
