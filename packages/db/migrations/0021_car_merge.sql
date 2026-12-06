-- admin/13: merging cars. A merged-away car hands its plates and chassis to the car it became, so
-- it may be left without an identifier; every other car still needs a chassis or a registration.
CREATE OR REPLACE FUNCTION check_car_has_identifier() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target uuid;
  chassis varchar;
  merged uuid;
BEGIN
  IF TG_TABLE_NAME = 'cars' THEN
    target := NEW.id;
  ELSE
    target := OLD.car_id;
  END IF;
  SELECT chassis_no, merged_into_id INTO chassis, merged FROM cars WHERE id = target;
  IF NOT FOUND THEN
    RETURN NULL; -- the car itself was deleted in the same transaction
  END IF;
  IF merged IS NULL AND chassis IS NULL
     AND NOT EXISTS (SELECT 1 FROM car_registrations WHERE car_id = target) THEN
    RAISE EXCEPTION 'car % needs a chassis number or a registration', target
      USING ERRCODE = 'check_violation', CONSTRAINT = 'cars_has_identifier';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
-- An un-merge (undo) must give the car an identifier back: check when merged_into_id changes too.
DROP TRIGGER cars_has_identifier ON cars;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER cars_has_identifier
  AFTER INSERT OR UPDATE OF chassis_no, merged_into_id ON cars
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_car_has_identifier();--> statement-breakpoint
-- Duplicate suggestions: plates one character apart (levenshtein).
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;
