-- A dictated visit note keeps what the speech model wrote, exactly as it wrote it, beside the note the dentist saved.
-- The dental word list may change words in the draft (shown to the dentist as "corrected words"); this column keeps the
-- model's own text so that every change can be checked later. It is written once, when the note is created, and never changed.
alter table encounters add column dictation_original text, add column dictation_meta jsonb;
