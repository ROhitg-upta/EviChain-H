import {
  getApiBaseUrl,
  getApiUrl,
  buildApiUrl,
  getApiDiagnostics,
  isApiConfigured,
  isLocalApi,
  formatApiErrorMessage,
  classifyApiError,
  checkApiHealth,
  type ApiHealthStatus,
  type ClassifiedApiError,
  type ApiErrorKind,
} from "./api-config";

export {
  getApiBaseUrl,
  getApiUrl,
  buildApiUrl,
  getApiDiagnostics,
  isApiConfigured,
  isLocalApi,
  formatApiErrorMessage,
  classifyApiError,
  checkApiHealth,
  type ApiHealthStatus,
  type ClassifiedApiError,
  type ApiErrorKind,
};

const API_URL = getApiBaseUrl();

// ─── Shared types ─────────────────────────────────────────────────────────────

export type AuthResponse = {
  user: { id: string; email: string; name: string; role: string };
  accessToken: string;
  refreshToken: string;
};

export type CaseRecord = {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  leadUserId: string;
  lead?: { id: string; name: string; role: string } | null;
  evidenceCount?: number;
  readinessScore?: number | null;
  openFindingsCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type CustodyEvent = {
  id: string;
  evidenceId: string;
  action: string;
  actorUserId: string;
  actor?: { id: string; name: string; role: string } | null;
  fromUserId?: string | null;
  fromUser?: { id: string; name: string; role: string } | null;
  toUserId?: string | null;
  toUser?: { id: string; name: string; role: string } | null;
  fromLocation?: string | null;
  toLocation?: string | null;
  note: string;
  ipAddress?: string | null;
  timestamp: string;
};

export type EvidenceRecord = {
  id: string;
  name: string;
  type: string;
  ownerOrg: string;
  description?: string | null;
  status: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
  storageKey?: string;
  caseId?: string | null;
  case?: { id: string; title: string; status: string } | null;
  collectedById?: string;
  collectedBy?: { id: string; name: string; role: string } | null;
  currentCustodianId?: string | null;
  currentCustodian?: { id: string; name: string; role: string } | null;
  custodyEvents?: CustodyEvent[];
  versions?: EvidenceVersionRecord[];
  createdAt: string;
  updatedAt: string;
};

export type EvidenceVersionRecord = {
  id: string;
  evidenceId: string;
  versionNumber: number;
  versionType: "ORIGINAL" | "DERIVATIVE";
  type?: "ORIGINAL" | "DERIVATIVE";
  name: string;
  sizeBytes: number;
  mimeType: string;
  sha256: string;
  parentVersionId?: string | null;
  parentVersion?: { id: string; versionNumber: number; name: string } | null;
  parentVersionNumber?: number | null;
  createdById: string;
  createdBy: { id: string; name: string; role: string };
  reason?: string | null;
  createdAt: string;
  lastIntegrityStatus: "UNCHECKED" | "MATCH" | "MISMATCH" | "BASELINE_UNAVAILABLE" | "CHECK_FAILED";
  lastIntegrityCheckedAt?: string | null;
  lastCheckedAt?: string | null;
  lastIntegrityCheckedById?: string | null;
  lastIntegrityCheckedBy?: { id: string; name: string; role: string } | null;
  flaggedForReview: boolean;
};

export type StoredIntegrityResult = {
  result: "MATCH" | "MISMATCH" | "BASELINE_UNAVAILABLE" | "CHECK_FAILED";
  versionNumber: number;
  expectedHash?: string;
  observedHash?: string;
  checkedAt?: string;
  reason?: string;
  error?: string;
  flaggedForReview?: boolean;
};


export type CaseDetail = CaseRecord & {
  evidence: EvidenceRecord[];
  custodyEvents: CustodyEvent[];
};

export type PublicVerifyResult = {
  sha256: string;
  matched: boolean;
  verified?: boolean;
  result?: "VERIFIED" | "NOT_FOUND" | "INVALID_REQUEST";
  filename?: string;
  fileType?: string;
  fileSize?: number;
  evidence?: {
    id: string;
    name: string;
    filename?: string;
    type: string;
    fileType?: string;
    fileSize?: number;
    sizeBytes?: number;
    ownerOrg: string;
    status: string;
    registeredAt: string;
  } | null;
  note?: string;
};

export type UploadEvidenceResult = {
  id: string;
  name?: string;
  filename?: string;
  type?: string;
  ownerOrg?: string;
  sha256: string;
  sizeBytes?: number;
  size?: number;
  mimeType: string;
  status: string;
  createdAt: string;
  caseId?: string | null;
  uploader?: { id: string; name: string; role: string };
};

// ─── Safe JSON parser ─────────────────────────────────────────────────────────

/**
 * Safely parse a Response as JSON.
 * If the server returns HTML (e.g. a Next.js 404 page or an unhandled Express error)
 * we surface a human-readable message instead of throwing "Unexpected token '<'".
 */
async function safeJson<T>(res: Response, endpointPath?: string): Promise<T> {
  const text = await res.text();
  const ct = res.headers.get("content-type") ?? "";

  if (!ct.includes("application/json")) {
    throw new Error(formatApiErrorMessage(null, res.status, endpointPath));
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Server returned HTTP ${res.status} but the JSON response was malformed.`);
  }
}

/** Extract a human-readable message from any error shape the backend sends. */
function extractError(data: unknown, fallback: string): string {
  if (!data || typeof data !== "object") return fallback;
  const d = data as Record<string, unknown>;

  // Format: { error: { message: "...", code: "..." } }
  if (d.error && typeof d.error === "object") {
    const nested = d.error as Record<string, unknown>;
    if (typeof nested.message === "string") return nested.message;
  }

  // Format: { error: "..." }
  if (typeof d.error === "string") return d.error;

  // Format: { message: "..." }
  if (typeof d.message === "string") return d.message;

  // Zod flatten() shape: { formErrors: string[], fieldErrors: Record<string, string[]> }
  if (typeof d.fieldErrors === "object" || typeof d.formErrors === "object") {
    const ze = d as { formErrors?: string[]; fieldErrors?: Record<string, string[]> };
    const fields = ze.fieldErrors
      ? Object.entries(ze.fieldErrors)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`)
          .join(" · ")
      : "";
    const forms = ze.formErrors?.join(" · ") ?? "";
    const msg = [forms, fields].filter(Boolean).join(" · ");
    return msg || fallback;
  }

  return fallback;
}

let refreshPromise: Promise<string | null> | null = null;

/**
 * Silently refreshes the access token using the httpOnly refreshToken cookie.
 * Prevents multiple simultaneous refresh requests using a singleton promise.
 */
export async function refreshToken(): Promise<AuthResponse | null> {
  try {
    const url = buildApiUrl("/auth/refresh");
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
    });

    if (!res.ok) {
      return null;
    }

    const data = await safeJson<AuthResponse>(res, "/auth/refresh");
    if (typeof window !== "undefined" && data.accessToken) {
      localStorage.setItem("evichain-token-v1", data.accessToken);
      if (data.refreshToken) {
        localStorage.setItem("evichain-refresh-v1", data.refreshToken);
      }
      localStorage.setItem(
        "evichain-session-v1",
        JSON.stringify({
          id: data.user.id,
          email: data.user.email,
          name: data.user.name,
          role: data.user.role,
          initials: data.user.name
            .split(" ")
            .map((part) => part.charAt(0))
            .join("")
            .slice(0, 2)
            .toUpperCase(),
        }),
      );
    }
    return data;
  } catch {
    return null;
  }
}

async function performSilentRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const data = await refreshToken();
      return data?.accessToken ?? null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

/** Shared fetch wrapper: throws on network error with a friendly message.
 *  Includes credentials by default, automatically retries network failures, and refreshes token on 401. */
async function apiFetch(
  urlOrPath: string,
  init?: RequestInit,
  isRetry = false,
  networkAttempt = 0,
): Promise<Response> {
  const url = buildApiUrl(urlOrPath);
  const mergedInit: RequestInit = {
    ...init,
    credentials: init?.credentials ?? "include",
  };

  let res: Response;
  try {
    res = await fetch(url, mergedInit);
  } catch (err) {
    if (networkAttempt < 2) {
      const backoffMs = (networkAttempt + 1) * 350;
      await new Promise((r) => setTimeout(r, backoffMs));
      return apiFetch(urlOrPath, init, isRetry, networkAttempt + 1);
    }
    throw new Error(formatApiErrorMessage(err, undefined, urlOrPath));
  }

  // Handle 401 Unauthorized with token refresh retry
  if (res.status === 401 && !isRetry && !url.includes("/auth/")) {
    const newAccessToken = await performSilentRefresh();

    if (newAccessToken) {
      // Clone headers and retry request with updated Authorization header
      const headers = new Headers(mergedInit.headers);
      headers.set("Authorization", `Bearer ${newAccessToken}`);

      return apiFetch(urlOrPath, { ...mergedInit, headers }, true, 0);
    }

    // Refresh failed or returned null — clear local session and redirect
    if (typeof window !== "undefined") {
      localStorage.removeItem("evichain-session-v1");
      localStorage.removeItem("evichain-token-v1");
      localStorage.removeItem("evichain-refresh-v1");
      window.location.replace("/login");
      throw new Error("Session expired. Please sign in again.");
    }
  }

  return res;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export async function login(email: string, password: string) {
  const res = await apiFetch(`${API_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    const data = await safeJson<{ error: unknown }>(res);
    throw new Error(extractError(data, "Login failed"));
  }

  return safeJson<AuthResponse>(res);
}

export async function register(
  email: string,
  password: string,
  name: string,
  role: string,
) {
  const res = await apiFetch(`${API_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, name, role }),
  });

  if (!res.ok) {
    const data = await safeJson<{ error: unknown }>(res);
    throw new Error(extractError(data, "Registration failed"));
  }

  return safeJson<AuthResponse>(res);
}

export async function logout(token?: string | null): Promise<void> {
  try {
    const url = buildApiUrl("/auth/logout");
    await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  } catch (err) {
    console.error("Logout request error:", err);
  }
}


// â”€â”€â”€ Cases â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export async function getCases(
  token: string,
  params?: { status?: string; priority?: string; q?: string },
): Promise<CaseRecord[]> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.priority) query.set("priority", params.priority);
  if (params?.q) query.set("q", params.q);

  const qs = query.toString() ? `?${query.toString()}` : "";
  const res = await apiFetch(`${API_URL}/cases${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const data = await safeJson<{ error: string }>(res);
    throw new Error(data.error || "Failed to fetch cases");
  }

  return safeJson<CaseRecord[]>(res);
}

export async function deleteCase(token: string, id: string): Promise<{ message: string }> {
  const res = await apiFetch(`${API_URL}/cases/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const err = await safeJson<{ error: string }>(res);
    throw new Error(err.error || "Failed to delete case");
  }

  return safeJson<{ message: string }>(res);
}


export async function getCaseById(token: string, id: string): Promise<CaseDetail> {
  const res = await apiFetch(`${API_URL}/cases/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const data = await safeJson<{ error: string }>(res);
    throw new Error(data.error || "Failed to fetch case");
  }

  return safeJson<CaseDetail>(res);
}

export async function createCase(
  token: string,
  data: { title: string; description?: string; status?: string; priority?: string },
) {
  const res = await apiFetch(`${API_URL}/cases`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const err = await safeJson<{ error: string }>(res);
    throw new Error(err.error || "Failed to create case");
  }

  return safeJson<CaseRecord>(res);
}

export async function updateCase(
  token: string,
  id: string,
  data: { title?: string; description?: string; status?: string; priority?: string },
) {
  const res = await apiFetch(`${API_URL}/cases/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const err = await safeJson<{ error: string }>(res);
    throw new Error(err.error || "Failed to update case");
  }

  return safeJson<CaseRecord>(res);
}

export async function linkEvidenceToCase(
  token: string,
  caseId: string,
  evidenceId: string,
) {
  const res = await apiFetch(
    `${API_URL}/cases/${caseId}/evidence/${evidenceId}`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` } },
  );

  if (!res.ok) {
    const err = await safeJson<{ error: string }>(res);
    throw new Error(err.error || "Failed to link evidence");
  }

  return safeJson<EvidenceRecord>(res);
}

// â”€â”€â”€ Evidence â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export async function getEvidence(token: string): Promise<EvidenceRecord[]> {
  const res = await apiFetch(`${API_URL}/evidence`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const data = await safeJson<{ error: string }>(res);
    throw new Error(data.error || "Failed to fetch evidence");
  }

  return safeJson<EvidenceRecord[]>(res);
}

export async function getEvidenceById(
  token: string,
  id: string,
): Promise<EvidenceRecord> {
  const res = await apiFetch(`${API_URL}/evidence/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const data = await safeJson<{ error: string }>(res);
    throw new Error(data.error || "Failed to fetch evidence");
  }

  return safeJson<EvidenceRecord>(res);
}

/**
 * Upload evidence with real XHR progress.
 * `onProgress` receives a 0-100 percentage value.
 */
export function uploadEvidence(
  token: string,
  formData: FormData,
  onProgress?: (pct: number) => void,
  idempotencyKey?: string,
): Promise<UploadEvidenceResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const endpoint = "/evidence";
    const targetUrl = buildApiUrl(endpoint);

    xhr.open("POST", targetUrl);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    if (idempotencyKey) {
      xhr.setRequestHeader("Idempotency-Key", idempotencyKey);
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.onload = () => {
      const ct = xhr.getResponseHeader("content-type") ?? "";
      if (!ct.includes("application/json")) {
        reject(
          new Error(
            formatApiErrorMessage(null, xhr.status, endpoint),
          ),
        );
        return;
      }

      let data: Record<string, unknown>;
      try {
        data = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        reject(new Error("Server returned malformed JSON"));
        return;
      }

      if (xhr.status >= 400) {
        reject(new Error((data.error as string) || (data.message as string) || "Upload failed"));
        return;
      }

      resolve(data as unknown as UploadEvidenceResult);
    };

    xhr.onerror = () =>
      reject(
        new Error(formatApiErrorMessage(new TypeError("Failed to fetch"), undefined, endpoint)),
      );

    xhr.send(formData);
  });
}

/** Alias kept for backward compatibility with existing pages. */
export async function createEvidence(token: string, formData: FormData) {
  return uploadEvidence(token, formData);
}

export interface SafeEvidenceResponse {
  id: string;
  caseId: string | null;
  filename: string;
  mimeType: string;
  size: number;
  sha256: string;
  status?: string;
  createdAt: string;

  uploader: {
    id: string;
    name: string;
    role: string;
  };
}

/**
 * Upload evidence directly linked to a specific case via POST /cases/:caseId/evidence
 */
export async function uploadCaseEvidence(
  token: string,
  caseId: string,
  file: File,
  metadata?: {
    description?: string;
    evidenceType?: string;
    ownerOrg?: string;
    name?: string;
  },
  onProgress?: (pct: number) => void,
  idempotencyKey?: string,
): Promise<SafeEvidenceResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (metadata?.name) formData.append("name", metadata.name);
  if (metadata?.description) formData.append("description", metadata.description);
  if (metadata?.evidenceType) formData.append("evidenceType", metadata.evidenceType);
  if (metadata?.ownerOrg) formData.append("ownerOrg", metadata.ownerOrg);

  const endpoint = `/cases/${caseId}/evidence`;
  const targetUrl = buildApiUrl(endpoint);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", targetUrl);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    if (idempotencyKey) {
      xhr.setRequestHeader("Idempotency-Key", idempotencyKey);
    }

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
    }

    xhr.onload = () => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        reject(new Error("Server returned non-JSON response"));
        return;
      }

      if (xhr.status >= 400) {
        reject(new Error((data.error as string) || (data.message as string) || `Upload failed with status ${xhr.status}`));
        return;
      }

      resolve(data as unknown as SafeEvidenceResponse);
    };

    xhr.onerror = () => {
      reject(new Error(formatApiErrorMessage(new TypeError("Failed to fetch"), undefined, endpoint)));
    };

    xhr.send(formData);
  });
}


/** Download evidence bytes from storage — logs DOWNLOADED custody event server-side. */
export async function downloadEvidence(
  token: string,
  id: string,
  versionNumber?: number,
): Promise<{ blob: Blob; filename: string }> {
  const url = typeof versionNumber === "number" && versionNumber > 0
    ? `${API_URL}/evidence/${id}/download?version=${versionNumber}`
    : `${API_URL}/evidence/${id}/download`;

  const res = await apiFetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Download failed";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {
      // fallback
    }
    throw new Error(errMsg);
  }

  let filename = "evidence.bin";
  const disposition = res.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/);
  if (match && match[1]) {
    try {
      filename = decodeURIComponent(match[1]);
    } catch {
      filename = match[1];
    }
  }

  const blob = await res.blob();
  return { blob, filename };
}

/** Retrieve all versions (Original + Derivatives) for an evidence record */
export async function getEvidenceVersions(token: string, evidenceId: string): Promise<EvidenceVersionRecord[]> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/versions`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await safeJson<Record<string, unknown>>(res);
    throw new Error(extractError(data, "Failed to load evidence versions"));
  }
  const data = await safeJson<{ evidenceId: string; count: number; versions: EvidenceVersionRecord[] }>(res);
  return data.versions;
}

/** Register a new derivative version with an audit-attributed reason */
export async function addEvidenceVersion(
  token: string,
  evidenceId: string,
  formData: FormData,
): Promise<{ message: string; version: EvidenceVersionRecord }> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/versions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  if (!res.ok) {
    const data = await safeJson<Record<string, unknown>>(res);
    throw new Error(extractError(data, "Failed to create evidence version"));
  }
  return safeJson<{ message: string; version: EvidenceVersionRecord }>(res);
}

/** Run server-side stored file integrity check against the actual vault bytes */
export async function verifyStoredFile(
  token: string,
  evidenceId: string,
  versionNumber: number,
): Promise<StoredIntegrityResult> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/versions/${versionNumber}/verify-stored`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await safeJson<Record<string, unknown>>(res);
    throw new Error(extractError(data, "Failed to verify stored file integrity"));
  }
  return safeJson<StoredIntegrityResult>(res);
}

/** Update allowlisted metadata with attributable before/after diff */
export async function updateEvidenceMetadata(
  token: string,
  evidenceId: string,
  payload: { description?: string; ownerOrg?: string; type?: string; reason?: string },
): Promise<{ modified: boolean; message: string; diff?: Record<string, { before: string | null; after: string | null }>; evidence: EvidenceRecord }> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/metadata`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await safeJson<Record<string, unknown>>(res);
    throw new Error(extractError(data, "Failed to update evidence metadata"));
  }
  return safeJson(res);
}

/** Retrieve complete chronological chain of custody events for an evidence record. */
export async function getEvidenceCustodyTimeline(
  token: string,
  evidenceId: string,
): Promise<CustodyEvent[]> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/custody`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const data = await safeJson<{ error: string }>(res);
    throw new Error(data.error || "Failed to fetch custody timeline");
  }

  return safeJson<CustodyEvent[]>(res);
}


// â”€â”€â”€ Public verification â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/** Upload a file; server computes SHA-256 and checks registry. No auth. */
export async function verifyEvidenceHash(sha256: string): Promise<PublicVerifyResult> {
  const res = await apiFetch(`${API_URL}/public/verify/hash`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sha256 }),
  });

  if (!res.ok) {
    const data = await safeJson<Record<string, unknown>>(res);
    throw new Error(extractError(data, "Verification failed"));
  }

  return safeJson<PublicVerifyResult>(res);
}

export function verifyEvidenceFile(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<PublicVerifyResult> {
  const endpoint = "/public/verify/file";
  const targetUrl = buildApiUrl(endpoint);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", targetUrl);

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
    }

    xhr.onload = () => {
      const ct = xhr.getResponseHeader("content-type") ?? "";
      if (!ct.includes("application/json")) {
        if (xhr.status === 413) {
          reject(new Error("File exceeds 50MB verification limit."));
          return;
        }
        if (xhr.status === 429) {
          reject(new Error("Too many verification requests. Please try again in one minute."));
          return;
        }
        reject(new Error(formatApiErrorMessage(null, xhr.status, endpoint)));
        return;
      }

      let data: Record<string, unknown>;
      try {
        data = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        reject(new Error("Server returned malformed JSON."));
        return;
      }

      if (xhr.status >= 400) {
        reject(new Error(extractError(data, "File verification failed")));
        return;
      }

      resolve(data as unknown as PublicVerifyResult);
    };

    xhr.onerror = () => {
      reject(new Error(formatApiErrorMessage(new TypeError("Failed to fetch"), undefined, endpoint)));
    };

    const fd = new FormData();
    fd.append("file", file);
    xhr.send(fd);
  });
}

export const verifyFile = verifyEvidenceFile;
export const verifyByHash = verifyEvidenceHash;
export const publicVerifyFile = verifyEvidenceFile;
export const publicVerifyHash = verifyEvidenceHash;

// ─── Audit ───────────────────────────────────────────────────────────────────

export type AuditLog = {
  id: string;
  actorUserId: string | null;
  actor?: { id: string; name: string; role: string; email?: string } | null;
  action: string;
  resourceType: string;
  resourceId: string;
  detailJson: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  timestamp: string;
  // Present only on GET /audit/:id
  relatedCase?: { id: string; title: string; status: string; priority?: string | null } | null;
  relatedEvidence?: { id: string; name: string; type: string; sha256: string; status: string; ownerOrg?: string } | null;
};

export type AuditPagination = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
};

export type AuditListResponse = {
  items: AuditLog[];
  pagination: AuditPagination;
  filters: Record<string, unknown>;
};

export type AuditFilterParams = {
  page?: number;
  pageSize?: number;
  limit?: number;
  resourceType?: string;
  resourceId?: string;
  caseId?: string;
  evidenceId?: string;
  actorUserId?: string;
  action?: string;
  from?: string;
  to?: string;
  q?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
};

export async function getAuditLogs(
  token: string,
  params?: AuditFilterParams,
): Promise<AuditListResponse> {
  const q = new URLSearchParams();
  if (params?.page)         q.set("page",         String(params.page));
  if (params?.pageSize)     q.set("pageSize",     String(params.pageSize));
  else if (params?.limit)   q.set("pageSize",     String(params.limit));
  if (params?.resourceType) q.set("resourceType", params.resourceType);
  if (params?.resourceId)   q.set("resourceId",   params.resourceId);
  if (params?.caseId)       q.set("caseId",       params.caseId);
  if (params?.evidenceId)   q.set("evidenceId",   params.evidenceId);
  if (params?.actorUserId)  q.set("actorUserId",  params.actorUserId);
  if (params?.action)       q.set("action",       params.action);
  if (params?.from)         q.set("from",         params.from);
  if (params?.to)           q.set("to",           params.to);
  if (params?.q)            q.set("q",            params.q);
  if (params?.sortBy)       q.set("sortBy",       params.sortBy);
  if (params?.sortOrder)    q.set("sortOrder",    params.sortOrder);

  const res = await apiFetch(`${API_URL}/audit?${q}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to fetch audit logs";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {}
    throw new Error(errMsg);
  }

  const data = await safeJson<AuditListResponse | AuditLog[]>(res);
  if (Array.isArray(data)) {
    return {
      items: data,
      pagination: { page: 1, pageSize: data.length, totalItems: data.length, totalPages: 1 },
      filters: {},
    };
  }
  return data;
}

export async function getAuditLogById(token: string, id: string): Promise<AuditLog> {
  const res = await apiFetch(`${API_URL}/audit/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to fetch audit log";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {}
    throw new Error(errMsg);
  }

  return safeJson<AuditLog>(res);
}

export type ExportAuditParams = AuditFilterParams & {
  format?: "json" | "csv";
};

export async function exportAuditLogs(
  token: string,
  params?: ExportAuditParams,
): Promise<string> {
  const format = params?.format ?? "csv";
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `evichain-audit-${dateStamp}.${format}`;

  const body: Record<string, unknown> = { format };
  if (params?.resourceType) body.resourceType = params.resourceType;
  if (params?.resourceId)   body.resourceId   = params.resourceId;
  if (params?.caseId)       body.caseId       = params.caseId;
  if (params?.evidenceId)   body.evidenceId   = params.evidenceId;
  if (params?.actorUserId)  body.actorUserId  = params.actorUserId;
  if (params?.action)       body.action       = params.action;
  if (params?.from)         body.from         = params.from;
  if (params?.to)           body.to           = params.to;
  if (params?.q)            body.q            = params.q;

  const res = await apiFetch(`${API_URL}/audit/export`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let errMsg = "Failed to export audit logs";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {}
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.URL.revokeObjectURL(url);

  return filename;
}

// ─── Reports & Compliance Intelligence ────────────────────────────────────────

export type ComplianceSummary = {
  period: { from: string; to: string };
  cases: { total: number; active: number; closed: number; archived: number };
  evidence: { total: number; verified: number; pending: number; integrityAlerts: number };
  custody: { created: number; transferred: number; accessed: number; downloaded: number };
  audit: { totalEvents: number; publicVerifications: number; failedActions: number };
  topActions: { action: string; count: number }[];
  activityByDay: { date: string; count: number }[];
  // Backwards compatibility properties
  totalCases?: number;
  totalEvidence?: number;
  avgResolutionDays?: number;
  casesByStatus?: { status: string; count: number }[];
  casesByMonth?: { month: string; count: number }[];
  evidenceByType?: { type: string; count: number }[];
  evidenceByMonth?: { month: string; count: number }[];
  topUploaders?: { name: string; count: number }[];
};

export type ReportData = ComplianceSummary;

export async function getReportsData(
  token: string,
  rangeOrDays?: string | number,
): Promise<ComplianceSummary> {
  const range = rangeOrDays || "30";
  const res = await apiFetch(`${API_URL}/reports/summary?range=${range}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to load report summary data";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {}
    throw new Error(errMsg);
  }

  const data = await safeJson<ComplianceSummary>(res);
  data.totalCases = data.cases?.total ?? 0;
  data.totalEvidence = data.evidence?.total ?? 0;
  data.avgResolutionDays = 0;
  data.casesByStatus = [
    { status: "Active", count: data.cases?.active ?? 0 },
    { status: "Closed", count: data.cases?.closed ?? 0 },
    { status: "Archived", count: data.cases?.archived ?? 0 },
  ];
  return data;
}

export async function exportReportPdf(
  token: string,
  rangeDays: string,
): Promise<Blob> {
  const res = await apiFetch(`${API_URL}/reports/export?range=${rangeDays}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Export failed";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {}
    throw new Error(errMsg);
  }

  return res.blob();
}

export async function downloadCaseReportPdf(
  token: string,
  caseId: string,
): Promise<string> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/summary.pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to download Case Intelligence PDF";
    try {
      const data = await safeJson<Record<string, unknown>>(res);
      errMsg = extractError(data, errMsg);
    } catch {}
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  const filename = `EviChain-Case-Report-${caseId.slice(0, 8)}.pdf`;
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.URL.revokeObjectURL(url);

  return filename;
}

// ─── Global search ───────────────────────────────────────────────────────────

export type SearchEntityType = "CASE" | "EVIDENCE" | "AUDIT" | "USER" | "NOTIFICATION" | "CUSTODY";

export interface SearchItem {
  id: string;
  type: SearchEntityType;
  title: string;
  subtitle?: string;
  status?: string;
  href: string;
  matchedFields: string[];
  metadata?: Record<string, unknown>;
}

export interface SearchGroup {
  type: SearchEntityType;
  label: string;
  total: number;
  items: SearchItem[];
}

export interface GlobalSearchResponse {
  query: string;
  mode: "suggestions" | "full";
  groups: SearchGroup[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  // Backwards compatibility legacy fields
  cases?: { id: string; title: string; status: string }[];
  evidence?: { id: string; name: string; sha256?: string; case?: { title: string } | null }[];
  users?: { id: string; name: string; email: string }[];
}

export interface SearchParams {
  q: string;
  types?: string;
  page?: number;
  pageSize?: number;
  caseId?: string;
  from?: string;
  to?: string;
  limitPerType?: number;
  mode?: "suggestions" | "full";
}

export async function globalSearch(
  token: string,
  queryOrParams: string | SearchParams,
): Promise<GlobalSearchResponse> {
  const params = new URLSearchParams();
  if (typeof queryOrParams === "string") {
    params.set("q", queryOrParams);
  } else {
    params.set("q", queryOrParams.q);
    if (queryOrParams.types) params.set("types", queryOrParams.types);
    if (queryOrParams.page) params.set("page", String(queryOrParams.page));
    if (queryOrParams.pageSize) params.set("pageSize", String(queryOrParams.pageSize));
    if (queryOrParams.caseId) params.set("caseId", queryOrParams.caseId);
    if (queryOrParams.from) params.set("from", queryOrParams.from);
    if (queryOrParams.to) params.set("to", queryOrParams.to);
    if (queryOrParams.limitPerType) params.set("limitPerType", String(queryOrParams.limitPerType));
    if (queryOrParams.mode) params.set("mode", queryOrParams.mode);
  }

  const res = await apiFetch(
    `${API_URL}/search?${params.toString()}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  if (!res.ok) {
    let errMsg = "Search failed";
    try {
      const data = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof data.error === "string") errMsg = data.error;
      else if (data.error?.message) errMsg = data.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  return safeJson<GlobalSearchResponse>(res);
}

export async function searchSuggestions(
  token: string,
  q: string,
): Promise<GlobalSearchResponse> {
  return globalSearch(token, { q, mode: "suggestions", limitPerType: 5 });
}

// â”€â”€â”€ User profile & preferences â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export async function getMyActivity(token: string): Promise<AuditLog[]> {
  const res = await apiFetch(`${API_URL}/audit?limit=50`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await safeJson<{ error: string }>(res);
    throw new Error(data.error || "Failed to fetch activity");
  }
  return safeJson<AuditLog[]>(res);
}

export async function updateMyProfile(
  token: string,
  data: { name: string },
): Promise<{ id: string; name: string; email: string; role: string }> {
  const res = await apiFetch(`${API_URL}/users/me`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await safeJson<{ error: string }>(res);
    throw new Error(err.error || "Failed to update profile");
  }
  return safeJson(res);
}

export async function changePassword(
  token: string,
  data: { currentPassword: string; newPassword: string },
): Promise<{ message: string; revokedSessions?: boolean }> {
  const res = await apiFetch(`${API_URL}/profile/change-password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof err.error === "object" ? err.error.message : err.error;
    throw new Error(msg || "Failed to change password");
  }
  return safeJson(res);
}

export async function getNotificationPreferences(
  token: string,
): Promise<Record<string, boolean>> {
  const res = await apiFetch(`${API_URL}/notifications/preferences`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    return {
      caseUpdates: true,
      evidenceUploads: true,
      custodyTransfers: true,
      securityAlerts: true,
      auditActivity: false,
      reportReady: true,
      weeklyDigest: false,
    };
  }
  return safeJson(res);
}

export async function updateNotificationPreferences(
  token: string,
  prefs: Record<string, boolean>,
): Promise<Record<string, boolean>> {
  const res = await apiFetch(`${API_URL}/notifications/preferences`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(prefs),
  });
  if (!res.ok) {
    let errMsg = "Failed to update notification preferences";
    try {
      const err = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof err.error === "string") errMsg = err.error;
      else if (err.error?.message) errMsg = err.error.message;
    } catch {}
    throw new Error(errMsg);
  }
  return safeJson(res);
}

// ─── Case comments & Collaboration ───────────────────────────────────────────

export type CaseComment = {
  id: string;
  caseId: string;
  content: string;
  parentId?: string | null;
  createdAt: string;
  updatedAt: string | null;
  editedAt?: string | null;
  deletedAt?: string | null;
  user: { id: string; name: string; email: string; role?: string };
  mentions: { userId: string; userName: string }[];
  replies: CaseComment[];
};

export type CaseMentionCandidate = {
  id: string;
  name: string;
  role: string;
  email: string;
};

export type CaseActivityItem = {
  id: string;
  type: "comment" | "annotation" | "custody" | "upload" | "audit";
  title: string;
  description: string;
  timestamp: string;
  actor: { id?: string; name: string; role?: string } | null;
  entityId: string;
  entityType: string;
  metadata?: Record<string, unknown>;
};

export type CaseActivityResponse = {
  items: CaseActivityItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export async function getCaseComments(token: string, caseId: string): Promise<CaseComment[]> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/comments`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<CaseComment[]>(res);
}

export async function createCaseComment(
  token: string,
  caseId: string,
  data: { content: string; mentions?: { userId: string; userName?: string }[] | string[]; parentId?: string | null; parentCommentId?: string | null },
): Promise<CaseComment> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/comments`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<CaseComment>(res);
}

export async function updateCaseComment(
  token: string,
  caseId: string,
  commentId: string,
  data: { content: string; reason?: string },
): Promise<CaseComment> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/comments/${commentId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<CaseComment>(res);
}

export async function deleteCaseComment(
  token: string,
  caseId: string,
  commentId: string,
): Promise<{ success: boolean; message: string; id: string }> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/comments/${commentId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson(res);
}

export async function getCaseMentionCandidates(
  token: string,
  caseId: string,
): Promise<CaseMentionCandidate[]> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/mention-candidates`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<CaseMentionCandidate[]>(res);
}

export async function getCaseActivity(
  token: string,
  caseId: string,
  params?: { type?: string; page?: number; pageSize?: number },
): Promise<CaseActivityResponse> {
  const q = new URLSearchParams();
  if (params?.type) q.set("type", params.type);
  if (params?.page) q.set("page", String(params.page));
  if (params?.pageSize) q.set("pageSize", String(params.pageSize));

  const qs = q.toString() ? `?${q.toString()}` : "";
  const res = await apiFetch(`${API_URL}/cases/${caseId}/activity${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<CaseActivityResponse>(res);
}

// ─── Evidence Annotations ─────────────────────────────────────────────────────

export type EvidenceAnnotation = {
  id: string;
  evidenceId?: string;
  userId?: string;
  type: string;
  points?: { x: number; y: number }[];
  coordinates?: { x: number; y: number; width?: number; height?: number } | { x: number; y: number }[] | null;
  pageNumber?: number | null;
  text?: string | null;
  note?: string | null;
  color: string;
  createdAt: string;
  editedAt?: string | null;
  user: { id?: string; name: string; role?: string; email?: string };
};

export async function getEvidenceAnnotations(
  token: string,
  evidenceId: string,
): Promise<EvidenceAnnotation[]> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/annotations`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<EvidenceAnnotation[]>(res);
}

export async function createEvidenceAnnotation(
  token: string,
  evidenceId: string,
  data: {
    type: string;
    coordinates?: unknown;
    points?: unknown;
    pageNumber?: number;
    text?: string;
    note?: string;
    color?: string;
  },
): Promise<EvidenceAnnotation> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/annotations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<EvidenceAnnotation>(res);
}

export async function updateEvidenceAnnotation(
  token: string,
  evidenceId: string,
  annotationId: string,
  data: {
    type?: string;
    coordinates?: unknown;
    points?: unknown;
    pageNumber?: number;
    text?: string;
    note?: string;
    color?: string;
    reason?: string;
  },
): Promise<EvidenceAnnotation> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/annotations/${annotationId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson<EvidenceAnnotation>(res);
}

export async function deleteEvidenceAnnotation(
  token: string,
  evidenceId: string,
  annotationId: string,
): Promise<{ success: boolean; message: string; id: string }> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/annotations/${annotationId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson(res);
}

export async function saveEvidenceAnnotations(
  token: string,
  evidenceId: string,
  annotations: Array<{ type: string; points?: { x: number; y: number }[]; coordinates?: unknown; text?: string; note?: string; color: string; pageNumber?: number }>,
): Promise<{ count: number }> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/annotations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ annotations }),
  });
  if (!res.ok) { const e = await safeJson<{ error: string }>(res); throw new Error(e.error || "Failed"); }
  return safeJson(res);
}

// ─── Real-Time Notifications ──────────────────────────────────────────────────

export type NotificationType =
  | "CASE_CREATED"
  | "CASE_UPDATED"
  | "CASE_DELETED"
  | "EVIDENCE_UPLOADED"
  | "CUSTODY_TRANSFER_RECEIVED"
  | "CUSTODY_TRANSFER_COMPLETED"
  | "EVIDENCE_ACCESSED"
  | "EVIDENCE_DOWNLOADED"
  | "INTEGRITY_VERIFIED"
  | "INTEGRITY_ALERT"
  | "REPORT_READY"
  | "AUDIT_EXPORT_READY"
  | "SECURITY_EVENT"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "transfer"
  | "mention";

export type AlertSeverity = "INFO" | "SUCCESS" | "WARNING" | "HIGH" | "CRITICAL" | "SECURITY";

export interface NotificationRecord {
  id: string;
  userId: string;
  type: NotificationType;
  severity?: AlertSeverity;
  actionRequired?: boolean;
  actionType?: string | null;
  actionPayload?: Record<string, unknown> | null;
  dismissedAt?: string | null;
  resolvedAt?: string | null;
  groupingKey?: string | null;
  title: string;
  message: string;
  link: string | null;
  entityType?: string | null;
  entityId?: string | null;
  read: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface GroupedNotificationRecord {
  groupKey: string;
  count: number;
  latest: NotificationRecord;
  items: NotificationRecord[];
}

export interface NotificationPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface NotificationListResponse {
  items: NotificationRecord[];
  notifications: NotificationRecord[];
  grouped?: GroupedNotificationRecord[];
  pagination: NotificationPagination;
  unreadCount: number;
  actionRequiredCount?: number;
}

export interface NeedsAttentionItem {
  id: string;
  source: "NOTIFICATION" | "FLAGGED_EVIDENCE" | "INACTIVE_CASE";
  severity: AlertSeverity;
  actionRequired: boolean;
  actionType: string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  link: string;
  createdAt: string;
  actionPayload?: Record<string, unknown> | null;
}

export function getNotificationStreamUrl(): string {
  return `${API_URL}/notifications/stream`;
}

export async function getNotifications(
  token: string,
  options?: {
    page?: number;
    pageSize?: number;
    limit?: number;
    unreadOnly?: boolean;
    type?: string;
    severity?: string;
    actionRequired?: boolean;
    includeDismissed?: boolean;
    grouped?: boolean;
    from?: string;
    to?: string;
  },
): Promise<NotificationListResponse> {
  const params = new URLSearchParams();
  if (options?.page) params.set("page", String(options.page));
  if (options?.pageSize) params.set("pageSize", String(options.pageSize));
  else if (options?.limit) params.set("pageSize", String(options.limit));
  if (options?.unreadOnly) params.set("unreadOnly", "true");
  if (options?.type) params.set("type", options.type);
  if (options?.severity) params.set("severity", options.severity);
  if (options?.actionRequired) params.set("actionRequired", "true");
  if (options?.includeDismissed) params.set("includeDismissed", "true");
  if (options?.grouped) params.set("grouped", "true");
  if (options?.from) params.set("from", options.from);
  if (options?.to) params.set("to", options.to);

  const res = await apiFetch(`${API_URL}/notifications?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to fetch notifications";
    try {
      const e = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof e.error === "string") errMsg = e.error;
      else if (e.error?.message) errMsg = e.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  const data = await safeJson<NotificationListResponse>(res);
  if (!data.items && data.notifications) {
    data.items = data.notifications;
  }
  if (!data.notifications && data.items) {
    data.notifications = data.items;
  }
  return data;
}

export async function getUnreadNotificationCount(token: string): Promise<number> {
  const res = await apiFetch(`${API_URL}/notifications/unread-count`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return 0;
  const data = await safeJson<{ unreadCount: number }>(res);
  return data.unreadCount ?? 0;
}

export async function markNotificationRead(token: string, id: string): Promise<NotificationRecord> {
  const res = await apiFetch(`${API_URL}/notifications/${id}/read`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to mark notification as read";
    try {
      const e = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof e.error === "string") errMsg = e.error;
      else if (e.error?.message) errMsg = e.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  return safeJson(res);
}

export async function markAllNotificationsRead(token: string): Promise<{ count: number; updatedCount: number }> {
  const res = await apiFetch(`${API_URL}/notifications/read-all`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to mark all notifications as read";
    try {
      const e = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof e.error === "string") errMsg = e.error;
      else if (e.error?.message) errMsg = e.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  const data = await safeJson<{ count: number; updatedCount?: number }>(res);
  return {
    count: data.updatedCount ?? data.count ?? 0,
    updatedCount: data.updatedCount ?? data.count ?? 0,
  };
}

export async function deleteNotification(token: string, id: string): Promise<{ message: string }> {
  const res = await apiFetch(`${API_URL}/notifications/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to delete notification";
    try {
      const e = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof e.error === "string") errMsg = e.error;
      else if (e.error?.message) errMsg = e.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  return safeJson(res);
}

export async function getNeedsAttentionAlerts(
  token: string,
): Promise<{ items: NeedsAttentionItem[]; count: number; criticalCount?: number; actionRequiredCount?: number }> {
  const res = await apiFetch(`${API_URL}/notifications/needs-attention`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { items: [], count: 0, criticalCount: 0, actionRequiredCount: 0 };
  return safeJson(res);
}

export async function executeAlertAction(
  token: string,
  id: string,
  actionType: string,
): Promise<NotificationRecord> {
  const res = await apiFetch(`${API_URL}/notifications/${id}/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ actionType }),
  });

  if (!res.ok) {
    let errMsg = "Failed to execute alert action";
    try {
      const e = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof e.error === "string") errMsg = e.error;
      else if (e.error?.message) errMsg = e.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  return safeJson(res);
}

export async function dismissNotificationAlert(token: string, id: string): Promise<NotificationRecord> {
  const res = await apiFetch(`${API_URL}/notifications/${id}/dismiss`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    let errMsg = "Failed to dismiss alert";
    try {
      const e = await safeJson<{ error?: { message?: string } | string }>(res);
      if (typeof e.error === "string") errMsg = e.error;
      else if (e.error?.message) errMsg = e.error.message;
    } catch {}
    throw new Error(errMsg);
  }

  return safeJson(res);
}

// ─── Bulk Operations ──────────────────────────────────────────────────────────

export async function bulkUploadEvidence(
  token: string,
  files: File[],
  data?: { caseId?: string; ownerOrg?: string; type?: string },
): Promise<{ message: string; count: number; items: EvidenceRecord[] }> {
  const formData = new FormData();
  files.forEach((f) => formData.append("files", f));
  if (data?.caseId) formData.append("caseId", data.caseId);
  if (data?.ownerOrg) formData.append("ownerOrg", data.ownerOrg);
  if (data?.type) formData.append("type", data.type);

  const res = await apiFetch(`${API_URL}/evidence/bulk-upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Bulk upload failed");
  }

  return safeJson(res);
}

export async function bulkDownloadEvidence(token: string, evidenceIds: string[]): Promise<Blob> {
  const res = await apiFetch(`${API_URL}/evidence/bulk-download`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ evidenceIds }),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Bulk download failed");
  }

  return res.blob();
}

// ─── Custody Transfer ─────────────────────────────────────────────────────────

export async function transferEvidenceCustody(
  token: string,
  evidenceId: string,
  data: { toUserId: string; toLocation?: string; fromLocation?: string; note?: string },
): Promise<{ message: string; custodyEvent: CustodyEvent }> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/transfer`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Custody transfer failed");
  }

  return safeJson(res);
}

// ─── Advanced Search & Saved Presets ──────────────────────────────────────────

export interface SearchPresetRecord {
  id: string;
  userId: string;
  name: string;
  filters: Record<string, unknown>;
  createdAt: string;
}

export async function advancedSearch(
  token: string,
  params: {
    q?: string;
    type?: string;
    status?: string;
    caseId?: string;
    ownerOrg?: string;
    uploaderId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  },
): Promise<{
  query: string;
  totalMatches: number;
  results: Array<EvidenceRecord & { relevanceScore: number }>;
}> {
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "") searchParams.set(k, String(v));
  });

  const res = await apiFetch(`${API_URL}/search/advanced?${searchParams.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Advanced search failed");
  }

  return safeJson(res);
}

export async function getSearchPresets(token: string): Promise<SearchPresetRecord[]> {
  const res = await apiFetch(`${API_URL}/search/presets`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to fetch search presets");
  }

  return safeJson(res);
}

export async function saveSearchPreset(
  token: string,
  name: string,
  filters: Record<string, unknown>,
): Promise<SearchPresetRecord> {
  const res = await apiFetch(`${API_URL}/search/presets`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, filters }),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to save search preset");
  }

  return safeJson(res);
}

export async function deleteSearchPreset(token: string, id: string): Promise<{ message: string }> {
  const res = await apiFetch(`${API_URL}/search/presets/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to delete search preset");
  }

  return safeJson(res);
}

// ─── PDF Certificates & Reports ───────────────────────────────────────────────

export async function downloadEvidenceCertificate(token: string, evidenceId: string, versionNumber?: number): Promise<Blob> {
  const url = typeof versionNumber === "number" && versionNumber > 0
    ? `${API_URL}/evidence/${evidenceId}/certificate?version=${versionNumber}`
    : `${API_URL}/evidence/${evidenceId}/certificate`;

  const res = await apiFetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to generate evidence certificate");
  }

  return res.blob();
}

export async function downloadCaseSummaryPDF(token: string, caseId: string): Promise<Blob> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/export/pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to generate case summary PDF");
  }

  return res.blob();
}

export async function downloadEvidenceCsv(
  token: string,
  filters?: { status?: string; caseId?: string; type?: string },
): Promise<Blob> {
  const params = new URLSearchParams();
  if (filters?.status) params.set("status", filters.status);
  if (filters?.caseId) params.set("caseId", filters.caseId);
  if (filters?.type) params.set("type", filters.type);

  const res = await apiFetch(`${API_URL}/evidence/export/csv?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to export evidence CSV");
  }

  return res.blob();
}

// ─── Users & Admin Management API ─────────────────────────────────────────────

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: "ADMINISTRATOR" | "INVESTIGATOR" | "AUDITOR" | "CUSTODIAN";
  isActive?: boolean;
  lastLogin?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUsersResponse {
  items: UserRecord[];
  users: UserRecord[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface SystemSettings {
  organizationName: string;
  retentionPolicyDays: number;
  requireMfa: boolean;
  allowPublicVerification: boolean;
  sessionTimeoutMinutes: number;
}

export interface SecurityOverview {
  userId: string;
  email: string;
  lastLogin: string | null;
  accountCreated: string;
  activeSessions: number;
  recentEvents: Array<{
    id: string;
    action: string;
    ipAddress?: string | null;
    userAgent?: string | null;
    timestamp: string;
  }>;
}

export async function getAllUsers(token: string): Promise<UserRecord[]> {
  const res = await apiFetch(`${API_URL}/users`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: string }>(res);
    throw new Error(e.error || "Failed to fetch users");
  }

  return safeJson<UserRecord[]>(res);
}

export async function getAdminUsers(
  token: string,
  params?: { page?: number; pageSize?: number; role?: string; status?: string; q?: string },
): Promise<AdminUsersResponse> {
  const qp = new URLSearchParams();
  if (params?.page) qp.set("page", String(params.page));
  if (params?.pageSize) qp.set("pageSize", String(params.pageSize));
  if (params?.role) qp.set("role", params.role);
  if (params?.status) qp.set("status", params.status);
  if (params?.q) qp.set("q", params.q);

  const res = await apiFetch(`${API_URL}/admin/users?${qp.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch admin users");
  }

  return safeJson<AdminUsersResponse>(res);
}

export async function createAdminUser(
  token: string,
  data: { name: string; email: string; password: string; role: string },
): Promise<{ message: string; user: UserRecord }> {
  const res = await apiFetch(`${API_URL}/admin/users`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to create user");
  }

  return safeJson(res);
}

export async function updateAdminUserRole(
  token: string,
  id: string,
  role: "ADMINISTRATOR" | "INVESTIGATOR" | "AUDITOR" | "CUSTODIAN",
): Promise<{ message: string; user: UserRecord }> {
  const res = await apiFetch(`${API_URL}/admin/users/${id}/role`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ role }),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to update user role");
  }

  return safeJson(res);
}

export async function updateAdminUserStatus(
  token: string,
  id: string,
  isActive: boolean,
): Promise<{ message: string; user: UserRecord }> {
  const res = await apiFetch(`${API_URL}/admin/users/${id}/status`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ isActive }),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to update user status");
  }

  return safeJson(res);
}

export async function updateUserRole(
  token: string,
  id: string,
  role: "ADMINISTRATOR" | "INVESTIGATOR" | "AUDITOR" | "CUSTODIAN",
): Promise<UserRecord> {
  return (await updateAdminUserRole(token, id, role)).user;
}

export async function deleteUser(token: string, id: string): Promise<{ message: string }> {
  const res = await apiFetch(`${API_URL}/admin/users/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to delete user");
  }

  return safeJson(res);
}

export async function getAdminSettings(token: string): Promise<SystemSettings> {
  const res = await apiFetch(`${API_URL}/admin/settings`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to load system settings");
  }

  return safeJson<SystemSettings>(res);
}

export async function updateAdminSettings(
  token: string,
  settings: Partial<SystemSettings>,
): Promise<{ message: string; settings: SystemSettings }> {
  const res = await apiFetch(`${API_URL}/admin/settings`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(settings),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to update system settings");
  }

  return safeJson(res);
}

// ─── Profile API ─────────────────────────────────────────────────────────────

export async function getProfile(token: string): Promise<UserRecord> {
  const res = await apiFetch(`${API_URL}/profile`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch profile");
  }

  return safeJson<UserRecord>(res);
}

export async function updateProfile(
  token: string,
  data: { name: string },
): Promise<{ message: string; user: UserRecord }> {
  const res = await apiFetch(`${API_URL}/profile`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to update profile");
  }

  return safeJson(res);
}

export async function getProfileSecurity(token: string): Promise<SecurityOverview> {
  const res = await apiFetch(`${API_URL}/profile/security`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch security overview");
  }

  return safeJson<SecurityOverview>(res);
}

// ═══════════════════════════════════════════════════════════════════
// Module 15: Evidence Integrity Intelligence Engine Types & Methods
// ═══════════════════════════════════════════════════════════════════

export type AssessmentStatus = "HEALTHY" | "NEEDS_REVIEW" | "AT_RISK" | "CRITICAL";
export type FindingSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type FindingStatus = "OPEN" | "ACKNOWLEDGED" | "RESOLVED";

export interface IntegrityAssessmentRecord {
  id: string;
  evidenceId?: string | null;
  caseId?: string | null;
  assessmentType: "EVIDENCE" | "CASE";
  overallScore: number;
  overallStatus: AssessmentStatus;
  findingsSummary: {
    total: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  assessedByUserId?: string | null;
  source: string;
  engineVersion: string;
  assessedAt: string;
}

export interface IntegrityFindingRecord {
  id: string;
  assessmentId: string;
  evidenceId?: string | null;
  caseId?: string | null;
  code: string;
  severity: FindingSeverity;
  title: string;
  description: string;
  remediation: string;
  evidenceJson?: Record<string, unknown> | null;
  status: FindingStatus;
  detectedAt: string;
  acknowledgedAt?: string | null;
  resolvedAt?: string | null;
  resolutionNote?: string | null;
}

export interface EvidenceIntegrityData {
  assessment: IntegrityAssessmentRecord | null;
  findings: IntegrityFindingRecord[];
  disclaimer: string;
}

export interface CaseEvidenceBreakdown {
  id: string;
  name: string;
  sha256: string;
  status: string;
  score: number | null;
  assessmentStatus: AssessmentStatus | "NOT_ASSESSED";
}

export interface CaseIntegrityData {
  assessment: IntegrityAssessmentRecord | null;
  findings: IntegrityFindingRecord[];
  evidenceBreakdown: CaseEvidenceBreakdown[];
  distribution: {
    healthy: number;
    needsReview: number;
    atRisk: number;
    critical: number;
    unassessed: number;
  };
  disclaimer: string;
}

export interface IntegrityDashboardSummary {
  averageEvidenceScore: number;
  averageCaseScore: number;
  evidenceAssessedCount: number;
  totalEvidenceCount: number;
  casesAssessedCount: number;
  totalCasesCount: number;
  findingsDistribution: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  criticalFindings: Array<{
    id: string;
    title: string;
    code: string;
    severity: string;
    evidenceId?: string | null;
    caseId?: string | null;
    detectedAt: string;
    evidence?: { id: string; name: string } | null;
    case?: { id: string; title: string } | null;
  }>;
}

export async function getEvidenceIntegrity(evidenceId: string, token: string): Promise<EvidenceIntegrityData> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/integrity`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch evidence integrity");
  }
  return safeJson<EvidenceIntegrityData>(res);
}

export async function assessEvidenceIntegrity(evidenceId: string, token: string): Promise<EvidenceIntegrityData> {
  const res = await apiFetch(`${API_URL}/evidence/${evidenceId}/integrity/assess`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to execute evidence assessment");
  }
  return safeJson<EvidenceIntegrityData>(res);
}

export async function getCaseIntegrity(caseId: string, token: string): Promise<CaseIntegrityData> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/integrity`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch case integrity readiness");
  }
  return safeJson<CaseIntegrityData>(res);
}

export async function assessCaseIntegrity(caseId: string, token: string): Promise<CaseIntegrityData> {
  const res = await apiFetch(`${API_URL}/cases/${caseId}/integrity/assess`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to execute case assessment");
  }
  return safeJson<CaseIntegrityData>(res);
}

export async function getIntegrityFindings(
  token: string,
  params?: { status?: string; severity?: string; caseId?: string; evidenceId?: string; page?: number; limit?: number },
): Promise<{ findings: IntegrityFindingRecord[]; total: number; page: number; limit: number }> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.severity) query.set("severity", params.severity);
  if (params?.caseId) query.set("caseId", params.caseId);
  if (params?.evidenceId) query.set("evidenceId", params.evidenceId);
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const url = `${API_URL}/integrity/findings${query.toString() ? `?${query.toString()}` : ""}`;
  const res = await apiFetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch integrity findings");
  }
  return safeJson(res);
}

export async function acknowledgeIntegrityFinding(findingId: string, token: string): Promise<IntegrityFindingRecord> {
  const res = await apiFetch(`${API_URL}/integrity/findings/${findingId}/acknowledge`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to acknowledge finding");
  }
  return safeJson<IntegrityFindingRecord>(res);
}

export async function resolveIntegrityFinding(
  findingId: string,
  resolutionNote: string,
  token: string,
): Promise<IntegrityFindingRecord> {
  const res = await apiFetch(`${API_URL}/integrity/findings/${findingId}/resolve`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ resolutionNote }),
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to resolve finding");
  }
  return safeJson<IntegrityFindingRecord>(res);
}

export async function getIntegrityDashboardSummary(token: string): Promise<IntegrityDashboardSummary> {
  const res = await apiFetch(`${API_URL}/integrity/dashboard-summary`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch dashboard summary");
  }
  return safeJson<IntegrityDashboardSummary>(res);
}

// ─── Module 16: National Forensics Operations Workspace ──────────────────────

export interface WorkspaceConfig {
  organizationName: string;
  unitName: string | null;
  jurisdictionLabel: string | null;
  classificationLabel: string;
  environment: string;
  allowPublicVerification: boolean;
}

export interface WorkspaceBriefingData {
  generatedAt: string;
  workspace: WorkspaceConfig;
  systemHealth: {
    api: "operational" | "degraded";
    database: "connected" | "disconnected";
    storage: "accessible" | "unreachable";
    checkedAt: string;
  };
  briefing: {
    criticalFindings: number;
    highPriorityAlerts: number;
    pendingIntegrityAssessments: number;
    activeCases: number;
    custodyActionsRequired: number;
    totalEvidenceInScope: number;
  };
  caseReadiness: {
    healthy: number;
    needsReview: number;
    atRisk: number;
    critical: number;
    unassessed: number;
    totalCases: number;
  };
  queues: {
    assignedToMe: Array<{
      id: string;
      title: string;
      status: string;
      priority: string;
      relationship: "LEAD" | "ASSIGNED" | "CUSTODIAN" | "AUDITOR";
      evidenceCount: number;
      readinessScore: number | null;
      readinessStatus: string;
      openFindingsCount: number;
      updatedAt: string;
    }>;
    needsEvidenceReview: Array<{
      id: string;
      name: string;
      sha256: string;
      status: string;
      caseId?: string | null;
      caseTitle?: string | null;
      highestSeverity: string;
      findingTitle?: string | null;
      score: number | null;
      updatedAt: string;
    }>;
    recentActivity: Array<{
      id: string;
      type: "CUSTODY" | "EVIDENCE_UPLOAD" | "INTEGRITY_ASSESSMENT" | "CASE_UPDATE";
      action: string;
      actorName: string;
      actorRole: string;
      targetId: string;
      targetTitle: string;
      link: string;
      timestamp: string;
    }>;
  };
}

export async function getWorkspaceConfig(): Promise<WorkspaceConfig> {
  const res = await apiFetch(`${API_URL}/workspace/config`);
  if (!res.ok) {
    return {
      organizationName: "EviChain Secure Workspace",
      unitName: null,
      jurisdictionLabel: null,
      classificationLabel: "AUTHORIZED ACCESS ONLY",
      environment: "production",
      allowPublicVerification: true,
    };
  }
  return safeJson<WorkspaceConfig>(res);
}

export async function getWorkspaceBriefing(token: string): Promise<WorkspaceBriefingData> {
  const res = await apiFetch(`${API_URL}/workspace/briefing`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to fetch workspace operational briefing");
  }
  return safeJson<WorkspaceBriefingData>(res);
}

export async function updateWorkspaceConfig(
  config: Partial<WorkspaceConfig>,
  token: string,
): Promise<WorkspaceConfig> {
  const res = await apiFetch(`${API_URL}/workspace/config`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const e = await safeJson<{ error: { message: string } | string }>(res);
    const msg = typeof e.error === "object" ? e.error.message : e.error;
    throw new Error(msg || "Failed to update workspace config");
  }
  return safeJson<WorkspaceConfig>(res);
}


