-- Store the actual rendered HTML sent for each transactional email so admin
-- can audit content from /admin/emails, not just subject/status. Previously
-- sendEmail() discarded the html after handing it to Resend.
alter table public.email_events add column if not exists html text;

comment on column public.email_events.html is
  'Rendered HTML body as sent to Resend. Nullable for rows created before this column existed.';
