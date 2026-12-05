-- Per-client From display name; NULL = the global SMTP_FROM_NAME. The From address is always SMTP_FROM_EMAIL.
ALTER TABLE clients ADD COLUMN from_name TEXT;
