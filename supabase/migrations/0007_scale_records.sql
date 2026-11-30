-- Temple: smart scale screenshots (PICOOC) as their own record type.
alter table public.health_documents drop constraint if exists health_documents_kind_check;
alter table public.health_documents add constraint health_documents_kind_check check (kind in (
  'blood_report', 'body_scale', 'consultation', 'prescription', 'scan', 'other'
));
