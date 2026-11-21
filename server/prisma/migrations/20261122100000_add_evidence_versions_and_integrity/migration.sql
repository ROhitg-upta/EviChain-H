-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EvidenceVersionType') THEN
    CREATE TYPE "EvidenceVersionType" AS ENUM ('ORIGINAL', 'DERIVATIVE');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StoredIntegrityStatus') THEN
    CREATE TYPE "StoredIntegrityStatus" AS ENUM ('UNCHECKED', 'MATCH', 'MISMATCH', 'BASELINE_UNAVAILABLE', 'CHECK_FAILED');
  END IF;
END $$;

-- CreateTable EvidenceVersion
CREATE TABLE IF NOT EXISTS "EvidenceVersion" (
    "id" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "versionType" "EvidenceVersionType" NOT NULL DEFAULT 'DERIVATIVE',
    "name" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "parentVersionId" TEXT,
    "createdById" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastIntegrityStatus" "StoredIntegrityStatus" NOT NULL DEFAULT 'UNCHECKED',
    "lastIntegrityCheckedAt" TIMESTAMP(3),
    "lastIntegrityCheckedById" TEXT,
    "flaggedForReview" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "EvidenceVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable IntegrityIncident
CREATE TABLE IF NOT EXISTS "IntegrityIncident" (
    "id" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "evidenceVersionId" TEXT NOT NULL,
    "expectedHash" TEXT NOT NULL,
    "observedHash" TEXT NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "serverTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "initiatedByUserId" TEXT,
    "details" JSONB,

    CONSTRAINT "IntegrityIncident_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE UNIQUE INDEX IF NOT EXISTS "EvidenceVersion_evidenceId_versionNumber_key" ON "EvidenceVersion"("evidenceId", "versionNumber");
CREATE INDEX IF NOT EXISTS "EvidenceVersion_evidenceId_versionNumber_idx" ON "EvidenceVersion"("evidenceId", "versionNumber");
CREATE INDEX IF NOT EXISTS "EvidenceVersion_sha256_idx" ON "EvidenceVersion"("sha256");
CREATE INDEX IF NOT EXISTS "EvidenceVersion_createdById_idx" ON "EvidenceVersion"("createdById");
CREATE INDEX IF NOT EXISTS "EvidenceVersion_storageKey_idx" ON "EvidenceVersion"("storageKey");

CREATE INDEX IF NOT EXISTS "IntegrityIncident_evidenceId_detectedAt_idx" ON "IntegrityIncident"("evidenceId", "detectedAt");
CREATE INDEX IF NOT EXISTS "IntegrityIncident_evidenceVersionId_idx" ON "IntegrityIncident"("evidenceVersionId");

-- AddForeignKeys
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EvidenceVersion_evidenceId_fkey') THEN
    ALTER TABLE "EvidenceVersion" ADD CONSTRAINT "EvidenceVersion_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EvidenceVersion_parentVersionId_fkey') THEN
    ALTER TABLE "EvidenceVersion" ADD CONSTRAINT "EvidenceVersion_parentVersionId_fkey" FOREIGN KEY ("parentVersionId") REFERENCES "EvidenceVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EvidenceVersion_createdById_fkey') THEN
    ALTER TABLE "EvidenceVersion" ADD CONSTRAINT "EvidenceVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EvidenceVersion_lastIntegrityCheckedById_fkey') THEN
    ALTER TABLE "EvidenceVersion" ADD CONSTRAINT "EvidenceVersion_lastIntegrityCheckedById_fkey" FOREIGN KEY ("lastIntegrityCheckedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IntegrityIncident_evidenceId_fkey') THEN
    ALTER TABLE "IntegrityIncident" ADD CONSTRAINT "IntegrityIncident_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IntegrityIncident_evidenceVersionId_fkey') THEN
    ALTER TABLE "IntegrityIncident" ADD CONSTRAINT "IntegrityIncident_evidenceVersionId_fkey" FOREIGN KEY ("evidenceVersionId") REFERENCES "EvidenceVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IntegrityIncident_initiatedByUserId_fkey') THEN
    ALTER TABLE "IntegrityIncident" ADD CONSTRAINT "IntegrityIncident_initiatedByUserId_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Backfill existing Evidence records as Version 1 (ORIGINAL)
INSERT INTO "EvidenceVersion" (
    "id",
    "evidenceId",
    "versionNumber",
    "versionType",
    "name",
    "sizeBytes",
    "mimeType",
    "sha256",
    "storageKey",
    "createdById",
    "reason",
    "createdAt",
    "lastIntegrityStatus"
)
SELECT
    gen_random_uuid(),
    e."id",
    1,
    'ORIGINAL'::"EvidenceVersionType",
    e."name",
    e."sizeBytes",
    e."mimeType",
    e."sha256",
    e."storageKey",
    e."collectedById",
    'Original seizure baseline intake',
    e."createdAt",
    CASE WHEN e."sha256" IS NULL OR e."sha256" = '' THEN 'BASELINE_UNAVAILABLE'::"StoredIntegrityStatus" ELSE 'UNCHECKED'::"StoredIntegrityStatus" END
FROM "Evidence" e
WHERE NOT EXISTS (
    SELECT 1 FROM "EvidenceVersion" ev WHERE ev."evidenceId" = e."id" AND ev."versionNumber" = 1
);
