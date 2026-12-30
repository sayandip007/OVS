-- Phase 8.15.1 / Production Audit Fix:
-- Align database default for voter_profiles.is_verified with schema.prisma (@default(false)).
-- Existing rows are intentionally preserved without mutation; only the column DEFAULT changes.
ALTER TABLE "voter_profiles"
ALTER COLUMN "is_verified" SET DEFAULT false;
