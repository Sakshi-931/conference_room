-- ============================================================================
-- Migration A: Lookup normalization, case/whitespace-insensitive unique indexes,
-- category format & metadata checks, and MEETING_STATUS protection trigger.
-- ============================================================================

-- 1. Normalize MEETING_TYPE codes to UPPER_SNAKE_CASE (preserving existing UUIDs)
UPDATE public.master_lookups
SET code = CASE code
  WHEN 'Sprint Planning'       THEN 'SPRINT_PLANNING'
  WHEN 'Sprint Demo'           THEN 'SPRINT_DEMO'
  WHEN 'Sprint Retrospective'  THEN 'SPRINT_RETROSPECTIVE'
  WHEN 'Sprint Grooming'       THEN 'SPRINT_GROOMING'
  WHEN 'Internal Team Meeting' THEN 'INTERNAL_TEAM_MEETING'
  WHEN 'Training Session'      THEN 'TRAINING_SESSION'
  WHEN 'Interview'             THEN 'INTERVIEW'
  WHEN 'Other'                 THEN 'OTHER'
  ELSE upper(regexp_replace(trim(code), '[^A-Za-z0-9]+', '_', 'g'))
END
WHERE category = 'MEETING_TYPE';

-- 2. Set user-friendly display labels on MEETING_STATUS (preserving exact workflow codes)
UPDATE public.master_lookups
SET label = CASE code
  WHEN 'PENDING'   THEN 'Pending Approval'
  WHEN 'CONFIRMED' THEN 'Confirmed'
  WHEN 'REJECTED'  THEN 'Rejected'
  WHEN 'CANCELLED' THEN 'Cancelled'
  ELSE label
END
WHERE category = 'MEETING_STATUS';

-- 3. Defensively trim whitespace and normalize category casing
UPDATE public.master_lookups
SET category = upper(trim(category)),
    code = trim(code),
    label = trim(label)
WHERE category <> upper(trim(category))
   OR code <> trim(code)
   OR label <> trim(label);

-- 4. Format, sort_order, and JSONB metadata object constraints
ALTER TABLE public.master_lookups
  DROP CONSTRAINT IF EXISTS master_lookups_category_format_chk,
  ADD CONSTRAINT master_lookups_category_format_chk
    CHECK (category ~ '^[A-Z][A-Z0-9_]{1,49}$'),
  DROP CONSTRAINT IF EXISTS master_lookups_sort_order_chk,
  ADD CONSTRAINT master_lookups_sort_order_chk
    CHECK (sort_order >= 0),
  DROP CONSTRAINT IF EXISTS master_lookups_metadata_object_chk,
  ADD CONSTRAINT master_lookups_metadata_object_chk
    CHECK (metadata IS NOT NULL AND jsonb_typeof(metadata) = 'object');

-- 5. Case/whitespace-insensitive unique indexes
CREATE UNIQUE INDEX IF NOT EXISTS master_lookups_cat_code_norm_uidx
  ON public.master_lookups (upper(trim(category)), upper(trim(code)));

CREATE UNIQUE INDEX IF NOT EXISTS master_lookups_cat_label_norm_uidx
  ON public.master_lookups (upper(trim(category)), lower(trim(label)))
  WHERE category IN ('MEETING_TYPE', 'MEETING_STATUS');

-- 6. Protect core MEETING_STATUS rows (with explicit transaction-local migration opt-in)
CREATE OR REPLACE FUNCTION private.protect_core_lookup_rows()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_allow_migration boolean;
  v_bad_key text;
  v_tone text;
  v_badge text;
  v_desc text;
BEGIN
  v_allow_migration :=
    NULLIF(current_setting('app.allow_core_lookup_migration', true), '') = 'true';

  IF v_allow_migration THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF upper(trim(COALESCE(NEW.category, ''))) = 'MEETING_STATUS' THEN
      RAISE EXCEPTION 'New MEETING_STATUS records cannot be inserted through application operations.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF upper(trim(OLD.category)) = 'MEETING_STATUS' THEN
      RAISE EXCEPTION 'Core MEETING_STATUS records cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF upper(trim(OLD.category)) = 'MEETING_STATUS'
     OR upper(trim(COALESCE(NEW.category, ''))) = 'MEETING_STATUS' THEN

    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Primary key id cannot be modified on MEETING_STATUS.';
    END IF;

    IF NEW.category IS DISTINCT FROM OLD.category THEN
      RAISE EXCEPTION 'Category cannot be changed on or into MEETING_STATUS.';
    END IF;

    IF NEW.code IS DISTINCT FROM OLD.code THEN
      RAISE EXCEPTION 'Core MEETING_STATUS codes are immutable.';
    END IF;

    IF NEW.is_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Core MEETING_STATUS records cannot be disabled.';
    END IF;

    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Audit timestamp created_at cannot be modified on MEETING_STATUS.';
    END IF;

    IF NEW.label IS NULL OR char_length(trim(NEW.label)) < 2 OR char_length(trim(NEW.label)) > 100 THEN
      RAISE EXCEPTION 'MEETING_STATUS label must be between 2 and 100 non-whitespace characters.';
    END IF;
    NEW.label := trim(NEW.label);

    IF NEW.sort_order IS NULL OR NEW.sort_order < 0 THEN
      RAISE EXCEPTION 'MEETING_STATUS sort_order must be a non-negative integer.';
    END IF;

    IF NEW.metadata IS NULL OR jsonb_typeof(NEW.metadata) <> 'object' THEN
      RAISE EXCEPTION 'MEETING_STATUS metadata must be a non-null JSON object.';
    END IF;

    SELECT k INTO v_bad_key
    FROM jsonb_object_keys(NEW.metadata) AS k
    WHERE k NOT IN ('tone', 'badge_variant', 'description', 'is_terminal')
    LIMIT 1;

    IF v_bad_key IS NOT NULL THEN
      RAISE EXCEPTION 'Metadata key "%" is not permitted on MEETING_STATUS.', v_bad_key;
    END IF;

    IF NEW.metadata ? 'tone' THEN
      IF jsonb_typeof(NEW.metadata -> 'tone') <> 'string' THEN
        RAISE EXCEPTION 'metadata.tone must be a JSON string.';
      END IF;
      v_tone := NEW.metadata ->> 'tone';
      IF v_tone NOT IN ('warning', 'success', 'danger', 'neutral', 'info') THEN
        RAISE EXCEPTION 'metadata.tone must be one of: warning, success, danger, neutral, info.';
      END IF;
    END IF;

    IF NEW.metadata ? 'badge_variant' THEN
      IF jsonb_typeof(NEW.metadata -> 'badge_variant') <> 'string' THEN
        RAISE EXCEPTION 'metadata.badge_variant must be a JSON string.';
      END IF;
      v_badge := trim(NEW.metadata ->> 'badge_variant');
      IF char_length(v_badge) < 1 OR char_length(v_badge) > 40 THEN
        RAISE EXCEPTION 'metadata.badge_variant must be 1 to 40 characters.';
      END IF;
    END IF;

    IF NEW.metadata ? 'description' THEN
      IF jsonb_typeof(NEW.metadata -> 'description') <> 'string' THEN
        RAISE EXCEPTION 'metadata.description must be a JSON string.';
      END IF;
      v_desc := trim(NEW.metadata ->> 'description');
      IF char_length(v_desc) < 1 OR char_length(v_desc) > 200 THEN
        RAISE EXCEPTION 'metadata.description must be 1 to 200 characters.';
      END IF;
    END IF;

    IF NEW.metadata ? 'is_terminal' THEN
      IF jsonb_typeof(NEW.metadata -> 'is_terminal') <> 'boolean' THEN
        RAISE EXCEPTION 'metadata.is_terminal must be a JSON boolean.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_core_master_lookups ON public.master_lookups;
CREATE TRIGGER trg_protect_core_master_lookups
  BEFORE INSERT OR UPDATE OR DELETE ON public.master_lookups
  FOR EACH ROW
  EXECUTE FUNCTION private.protect_core_lookup_rows();
