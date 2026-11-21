import { createHash } from "crypto";
import { prisma } from "../db";
import {
  getStorageAdapter,
  validateEvidenceFile,
  generateSafeStorageKey,
  cleanupStorageKey,
} from "../storage";
import { UploadError } from "./evidence-upload.service";

export interface CreateDerivativeInput {
  evidenceId: string;
  file: Express.Multer.File;
  reason: string;
  parentVersionNumber?: number;
  creatorId: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface UpdateMetadataInput {
  evidenceId: string;
  actorId: string;
  userRole: string;
  description?: string;
  ownerOrg?: string;
  type?: string;
  reason?: string;
  ipAddress?: string;
  userAgent?: string;
}

export type StoredIntegrityCheckResult =
  | { result: "MATCH"; versionNumber: number; expectedHash: string; observedHash: string; checkedAt: string }
  | { result: "MISMATCH"; versionNumber: number; expectedHash: string; observedHash: string; checkedAt: string; flaggedForReview: boolean }
  | { result: "BASELINE_UNAVAILABLE"; versionNumber: number; reason: string }
  | { result: "CHECK_FAILED"; versionNumber: number; error: string };

/**
 * Ensures that an existing evidence record has an official Version 1 (ORIGINAL)
 * baseline record in the EvidenceVersion table.
 */
export async function ensureOriginalVersion(evidenceId: string, tx: any = prisma) {
  const existingV1 = await tx.evidenceVersion.findUnique({
    where: {
      evidenceId_versionNumber: {
        evidenceId,
        versionNumber: 1,
      },
    },
  });

  if (existingV1) return existingV1;

  const evidence = await tx.evidence.findUnique({
    where: { id: evidenceId },
  });

  if (!evidence) {
    throw new UploadError("EVIDENCE_NOT_FOUND", "Evidence record not found", 404);
  }

  const hasBaseline = Boolean(evidence.sha256 && evidence.sha256.trim().length === 64);

  return tx.evidenceVersion.create({
    data: {
      evidenceId,
      versionNumber: 1,
      versionType: "ORIGINAL",
      name: evidence.name,
      sizeBytes: evidence.sizeBytes,
      mimeType: evidence.mimeType,
      sha256: evidence.sha256 || "",
      storageKey: evidence.storageKey,
      createdById: evidence.collectedById,
      reason: "Original seizure baseline intake",
      createdAt: evidence.createdAt,
      lastIntegrityStatus: hasBaseline ? "UNCHECKED" : "BASELINE_UNAVAILABLE",
    },
  });
}

/**
 * Checks if the user is authorized to access the evidence item.
 */
export async function verifyEvidenceAccessScope(evidenceId: string, userId?: string, userRole?: string) {
  const evidence = await prisma.evidence.findUnique({
    where: { id: evidenceId },
    include: {
      case: { select: { id: true, leadUserId: true, title: true } },
    },
  });

  if (!evidence) {
    return { status: 404, error: "Evidence not found", evidence: null };
  }

  if (!userId || !userRole) {
    return { status: 401, error: "Unauthorized", evidence: null };
  }

  if (userRole === "ADMINISTRATOR" || userRole === "AUDITOR") {
    return { status: 200, error: "", evidence };
  }

  const isCollectorOrCustodian =
    evidence.collectedById === userId || evidence.currentCustodianId === userId;
  const isCaseLead = Boolean(evidence.case && evidence.case.leadUserId === userId);

  if (isCollectorOrCustodian || isCaseLead) {
    return { status: 200, error: "", evidence };
  }

  return {
    status: 403,
    error: "You do not have permission to access this evidence record.",
    evidence: null,
  };
}

/**
 * Retrieves all versions for an evidence item.
 */
export async function getEvidenceVersions(evidenceId: string, userId: string, userRole: string) {
  const auth = await verifyEvidenceAccessScope(evidenceId, userId, userRole);
  if (auth.status !== 200 || !auth.evidence) {
    throw new UploadError(auth.status === 404 ? "NOT_FOUND" : "FORBIDDEN", auth.error, auth.status);
  }

  await ensureOriginalVersion(evidenceId);

  const versions = await prisma.evidenceVersion.findMany({
    where: { evidenceId },
    orderBy: { versionNumber: "asc" },
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      lastIntegrityCheckedBy: { select: { id: true, name: true, role: true } },
      parentVersion: { select: { id: true, versionNumber: true, name: true } },
    },
  });

  return versions;
}

/**
 * Retrieves a single version by its version number.
 */
export async function getEvidenceVersion(
  evidenceId: string,
  versionNumber: number,
  userId: string,
  userRole: string,
) {
  const auth = await verifyEvidenceAccessScope(evidenceId, userId, userRole);
  if (auth.status !== 200 || !auth.evidence) {
    throw new UploadError(auth.status === 404 ? "NOT_FOUND" : "FORBIDDEN", auth.error, auth.status);
  }

  await ensureOriginalVersion(evidenceId);

  const version = await prisma.evidenceVersion.findUnique({
    where: {
      evidenceId_versionNumber: {
        evidenceId,
        versionNumber,
      },
    },
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      lastIntegrityCheckedBy: { select: { id: true, name: true, role: true } },
      parentVersion: { select: { id: true, versionNumber: true, name: true } },
      integrityIncidents: {
        orderBy: { detectedAt: "desc" },
        include: {
          initiatedByUser: { select: { id: true, name: true, role: true } },
        },
      },
    },
  });

  if (!version) {
    throw new UploadError("VERSION_NOT_FOUND", `Version ${versionNumber} does not exist for this evidence.`, 404);
  }

  return version;
}

/**
 * Creates a new authorized derivative version for an evidence record.
 */
export async function createDerivativeVersion(input: CreateDerivativeInput) {
  const { evidenceId, file, reason, parentVersionNumber, creatorId, ipAddress, userAgent } = input;

  if (!reason || typeof reason !== "string" || reason.trim().length < 3) {
    throw new UploadError(
      "REASON_REQUIRED",
      "A substantive reason is required to register an evidence derivative version (e.g. 'Redacted review copy').",
      400,
    );
  }

  if (!file || !file.buffer) {
    throw new UploadError("FILE_REQUIRED", "A valid file binary is required for the new version.", 400);
  }

  // Verify creator user and role
  const creator = await prisma.user.findUnique({
    where: { id: creatorId },
    select: { id: true, name: true, role: true },
  });

  if (!creator) {
    throw new UploadError("USER_NOT_FOUND", "Creator account not found.", 401);
  }

  if (creator.role === "AUDITOR") {
    throw new UploadError(
      "AUDITOR_RESTRICTED",
      "Auditors are independent observers and cannot create evidence versions.",
      403,
    );
  }

  const auth = await verifyEvidenceAccessScope(evidenceId, creator.id, creator.role);
  if (auth.status !== 200 || !auth.evidence) {
    throw new UploadError(auth.status === 404 ? "NOT_FOUND" : "FORBIDDEN", auth.error, auth.status);
  }

  if (auth.evidence.status === "SEALED") {
    throw new UploadError("EVIDENCE_SEALED", "Cannot add versions to sealed evidence exhibits.", 400);
  }

  // Validate uploaded file
  const validation = validateEvidenceFile({
    name: file.originalname,
    sizeBytes: file.size,
    mimeType: file.mimetype,
  });

  if (!validation.valid) {
    const isSize = validation.error?.includes("maximum permitted limit");
    const isMime = validation.error?.includes("MIME type");
    const statusCode = isSize ? 413 : isMime ? 415 : 400;
    const code = isSize ? "FILE_TOO_LARGE" : isMime ? "FILE_TYPE_NOT_ALLOWED" : "VALIDATION_FAILED";
    throw new UploadError(code, validation.error || "Invalid file.", statusCode);
  }

  // Ensure original version 1 exists first
  await ensureOriginalVersion(evidenceId);

  // Compute SHA-256 on raw incoming byte buffer server-side
  const sha256 = createHash("sha256").update(file.buffer).digest("hex").toLowerCase();

  // Generate distinct, isolated safe storage key for derivative
  const storageKey = generateSafeStorageKey(file.originalname, "derivatives");
  const storage = getStorageAdapter();

  // 1. Upload to storage
  try {
    await storage.upload(storageKey, file.buffer, file.mimetype);
  } catch (storageErr) {
    console.error("Derivative storage upload failed:", storageErr);
    throw new UploadError("STORAGE_WRITE_FAILED", "Failed to store derivative file in vault.", 500);
  }

  // 2. Atomic database transaction
  let newVersion;
  try {
    newVersion = await prisma.$transaction(async (tx) => {
      // Find latest version number
      const latest = await tx.evidenceVersion.findFirst({
        where: { evidenceId },
        orderBy: { versionNumber: "desc" },
      });

      const nextVersionNumber = (latest?.versionNumber ?? 1) + 1;

      // Resolve parent version
      let parentVersionId: string | null = null;
      if (typeof parentVersionNumber === "number") {
        const parent = await tx.evidenceVersion.findUnique({
          where: { evidenceId_versionNumber: { evidenceId, versionNumber: parentVersionNumber } },
        });
        if (parent) parentVersionId = parent.id;
      } else if (latest) {
        parentVersionId = latest.id;
      }

      const created = await tx.evidenceVersion.create({
        data: {
          evidenceId,
          versionNumber: nextVersionNumber,
          versionType: "DERIVATIVE",
          name: file.originalname,
          sizeBytes: file.size,
          mimeType: file.mimetype,
          sha256,
          storageKey,
          parentVersionId,
          createdById: creator.id,
          reason: reason.trim(),
          lastIntegrityStatus: "UNCHECKED",
        },
        include: {
          createdBy: { select: { id: true, name: true, role: true } },
          parentVersion: { select: { id: true, versionNumber: true } },
        },
      });

      // Custody timeline event
      await tx.custodyEvent.create({
        data: {
          evidenceId,
          action: "VERSION_CREATED",
          actorUserId: creator.id,
          ipAddress: ipAddress ?? null,
          note: `Version ${nextVersionNumber} added · ${reason.trim()}`,
        },
      });

      // Attributable audit log with allowlisted details
      await tx.auditLog.create({
        data: {
          actorUserId: creator.id,
          action: "evidence.version_create",
          resourceType: "evidence",
          resourceId: evidenceId,
          detailJson: {
            versionNumber: nextVersionNumber,
            versionType: "DERIVATIVE",
            name: file.originalname,
            sha256,
            sizeBytes: file.size,
            mimeType: file.mimetype,
            parentVersionNumber: parentVersionNumber ?? latest?.versionNumber ?? 1,
            reason: reason.trim(),
          },
          ipAddress: ipAddress ?? null,
          userAgent: userAgent ?? null,
        },
      });

      return created;
    }, { timeout: 30000, maxWait: 15000 });
  } catch (dbErr) {
    // Cleanup stored object if DB write failed
    console.error("Database transaction failed during version creation; cleaning up storage key:", storageKey, dbErr);
    await cleanupStorageKey(storageKey);
    throw new UploadError("DATABASE_TRANSACTION_FAILED", "Failed to register new version in database.", 500);
  }

  return newVersion;
}

/**
 * Performs a rigorous server-side stored file integrity check.
 * Reads actual bytes from the vault and computes SHA-256.
 */
export async function verifyStoredFileIntegrity(
  evidenceId: string,
  versionNumber: number,
  verifierId: string,
  userRole: string,
  ipAddress?: string,
  userAgent?: string,
): Promise<StoredIntegrityCheckResult> {
  const auth = await verifyEvidenceAccessScope(evidenceId, verifierId, userRole);
  if (auth.status !== 200 || !auth.evidence) {
    throw new UploadError(auth.status === 404 ? "NOT_FOUND" : "FORBIDDEN", auth.error, auth.status);
  }

  await ensureOriginalVersion(evidenceId);

  const version = await prisma.evidenceVersion.findUnique({
    where: { evidenceId_versionNumber: { evidenceId, versionNumber } },
    include: { createdBy: { select: { id: true, name: true } } },
  });

  if (!version) {
    throw new UploadError("VERSION_NOT_FOUND", `Version ${versionNumber} not found`, 404);
  }

  // Check if baseline hash is missing or unavailable
  const baseline = version.sha256?.trim().toLowerCase();
  if (!baseline || baseline.length !== 64) {
    await prisma.evidenceVersion.update({
      where: { id: version.id },
      data: {
        lastIntegrityStatus: "BASELINE_UNAVAILABLE",
        lastIntegrityCheckedAt: new Date(),
        lastIntegrityCheckedById: verifierId,
      },
    });
    return {
      result: "BASELINE_UNAVAILABLE",
      versionNumber,
      reason: "No valid recorded baseline hash exists for this evidence version.",
    };
  }

  const verifier = await prisma.user.findUnique({
    where: { id: verifierId },
    select: { id: true, name: true, role: true },
  });

  const storage = getStorageAdapter();

  // Read actual stored bytes from vault
  let storedBuffer: Buffer;
  try {
    const exists = await storage.exists(version.storageKey);
    if (!exists) {
      await prisma.evidenceVersion.update({
        where: { id: version.id },
        data: {
          lastIntegrityStatus: "CHECK_FAILED",
          lastIntegrityCheckedAt: new Date(),
          lastIntegrityCheckedById: verifierId,
        },
      });
      return {
        result: "CHECK_FAILED",
        versionNumber,
        error: "Physical storage object is missing or unreachable in vault.",
      };
    }

    storedBuffer = await storage.downloadBuffer(version.storageKey);
  } catch (storageErr) {
    console.error("Storage read error during integrity verification:", storageErr);
    await prisma.evidenceVersion.update({
      where: { id: version.id },
      data: {
        lastIntegrityStatus: "CHECK_FAILED",
        lastIntegrityCheckedAt: new Date(),
        lastIntegrityCheckedById: verifierId,
      },
    });
    return {
      result: "CHECK_FAILED",
      versionNumber,
      error: "Storage adapter error or timeout encountered while reading stored bytes.",
    };
  }

  // Compute SHA-256 of the actual bytes read from storage
  const observedHash = createHash("sha256").update(storedBuffer).digest("hex").toLowerCase();
  const checkedAt = new Date();

  if (observedHash === baseline) {
    // Confirmed MATCH
    await prisma.evidenceVersion.update({
      where: { id: version.id },
      data: {
        lastIntegrityStatus: "MATCH",
        lastIntegrityCheckedAt: checkedAt,
        lastIntegrityCheckedById: verifierId,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorUserId: verifierId,
        action: "evidence.integrity_check",
        resourceType: "evidence",
        resourceId: evidenceId,
        detailJson: {
          versionNumber,
          result: "MATCH",
          expectedHash: baseline,
          observedHash,
          initiatorUserId: verifierId,
        },
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
      },
    });

    return {
      result: "MATCH",
      versionNumber,
      expectedHash: baseline,
      observedHash,
      checkedAt: checkedAt.toISOString(),
    };
  }

  // Confirmed MISMATCH!
  // Persist incident and flag version for review.
  // Explicit requirement: Attributed to the user who *initiated the check*, NOT who changed the file.
  const verifierName = verifier?.name || "an investigator";

  await prisma.$transaction(async (tx) => {
    await tx.evidenceVersion.update({
      where: { id: version.id },
      data: {
        lastIntegrityStatus: "MISMATCH",
        lastIntegrityCheckedAt: checkedAt,
        lastIntegrityCheckedById: verifierId,
        flaggedForReview: true,
      },
    });

    await tx.integrityIncident.create({
      data: {
        evidenceId,
        evidenceVersionId: version.id,
        expectedHash: baseline,
        observedHash,
        detectedAt: checkedAt,
        serverTime: checkedAt,
        initiatedByUserId: verifierId,
        details: {
          versionNumber,
          versionName: version.name,
          notice: "Stored file bytes SHA-256 mismatch with recorded baseline.",
        },
      },
    });

    await tx.custodyEvent.create({
      data: {
        evidenceId,
        action: "INTEGRITY_MISMATCH",
        actorUserId: verifierId,
        ipAddress: ipAddress ?? null,
        note: `Stored file integrity mismatch · Detected during a check initiated by ${verifierName}`,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: verifierId,
        action: "evidence.integrity_mismatch",
        resourceType: "evidence",
        resourceId: evidenceId,
        detailJson: {
          versionNumber,
          expectedHash: baseline,
          observedHash,
          initiatedByUserId: verifierId,
          initiatedByName: verifierName,
        },
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
      },
    });
  });

  return {
    result: "MISMATCH",
    versionNumber,
    expectedHash: baseline,
    observedHash,
    checkedAt: checkedAt.toISOString(),
    flaggedForReview: true,
  };
}

/**
 * Updates allowlisted evidence metadata with attributable audit diff.
 */
export async function updateEvidenceMetadata(input: UpdateMetadataInput) {
  const { evidenceId, actorId, userRole, description, ownerOrg, type, reason, ipAddress, userAgent } = input;

  if (userRole === "AUDITOR") {
    throw new UploadError("AUDITOR_RESTRICTED", "Auditors have read-only access and cannot edit metadata.", 403);
  }

  const auth = await verifyEvidenceAccessScope(evidenceId, actorId, userRole);
  if (auth.status !== 200 || !auth.evidence) {
    throw new UploadError(auth.status === 404 ? "NOT_FOUND" : "FORBIDDEN", auth.error, auth.status);
  }

  if (auth.evidence.status === "SEALED") {
    throw new UploadError("EVIDENCE_SEALED", "Cannot modify metadata of sealed evidence.", 400);
  }

  const current = auth.evidence;
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { id: true, name: true, role: true },
  });

  // Calculate genuine before/after diff for allowlisted fields
  const diff: Record<string, { before: string | null; after: string | null }> = {};

  if (description !== undefined && description.trim() !== (current.description || "").trim()) {
    diff.description = { before: current.description, after: description.trim() || null };
  }

  if (ownerOrg !== undefined && ownerOrg.trim() !== current.ownerOrg.trim() && ownerOrg.trim().length >= 2) {
    diff.ownerOrg = { before: current.ownerOrg, after: ownerOrg.trim() };
  }

  if (type !== undefined && type.trim() !== current.type.trim() && type.trim().length >= 1) {
    diff.type = { before: current.type, after: type.trim() };
  }

  // If no fields changed, return immediately without false audit log
  if (Object.keys(diff).length === 0) {
    return {
      modified: false,
      message: "No metadata changes detected.",
      evidence: current,
    };
  }

  const diffSummary = Object.keys(diff)
    .map((field) => `${field}: ${diff[field].before || "none"} → ${diff[field].after || "none"}`)
    .join(", ");

  const effectiveReason = reason?.trim() || "Metadata update";

  const updatedEvidence = await prisma.$transaction(async (tx) => {
    const ev = await tx.evidence.update({
      where: { id: evidenceId },
      data: {
        description: diff.description ? diff.description.after : undefined,
        ownerOrg: diff.ownerOrg ? diff.ownerOrg.after! : undefined,
        type: diff.type ? diff.type.after! : undefined,
      },
    });

    await tx.custodyEvent.create({
      data: {
        evidenceId,
        action: "METADATA_UPDATED",
        actorUserId: actorId,
        ipAddress: ipAddress ?? null,
        note: `Metadata updated · ${diffSummary}`,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: actorId,
        action: "evidence.metadata_update",
        resourceType: "evidence",
        resourceId: evidenceId,
        detailJson: {
          diff,
          reason: effectiveReason,
        },
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
      },
    });

    return ev;
  });

  return {
    modified: true,
    message: "Metadata updated successfully.",
    diff,
    evidence: updatedEvidence,
  };
}
