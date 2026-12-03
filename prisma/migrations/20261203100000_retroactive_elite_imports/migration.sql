ALTER TYPE "PointEntryType" ADD VALUE 'ELITE_BONUS';

ALTER TABLE "ImportCourierSnapshot"
  ADD COLUMN "sourcePoints" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "sourceDailyPoints" JSONB,
  ADD COLUMN "eliteMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1;

UPDATE "ImportCourierSnapshot"
SET
  "sourcePoints" = "points",
  "sourceDailyPoints" = "dailyPoints";

UPDATE "ImportCourierSnapshot" AS snapshot
SET
  "sourcePoints" = snapshot."points" / 1.5,
  "eliteMultiplier" = 1.5
FROM "ImportBatch" AS batch, "SystemSetting" AS setting
WHERE batch."id" = snapshot."batchId"
  AND setting."key" = 'points.eliteCourierIds'
  AND batch."createdAt" >= setting."updatedAt"
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(
      CASE
        WHEN jsonb_typeof(setting."value"->'ids') = 'array' THEN setting."value"->'ids'
        ELSE '[]'::jsonb
      END
    ) AS active("id")
    WHERE lower(active."id") = lower(snapshot."externalCourierId")
  );
