export type ModelRun = {
  runIndex?: number;
  scientificName?: string;
  confidence?: number;
  reasoning?: string;
  visibleFeatures?: string[];
  isPlant?: boolean;
  sdk?: string;
};

export type VerificationChecks = {
  species?: string | null;
  passed?: boolean;
  // Current verify Lambda shape.
  consistency?: { passed?: boolean; agreementCount?: number; species?: string | null; runs?: Array<string | null> };
  listMatch?: { passed?: boolean; approved?: boolean; corpusStatus?: string; acceptedName?: string | null };
  closeup?: { passed?: boolean; provided?: boolean };
  location?: { passed?: boolean; latitude?: number | null; longitude?: number | null; bounds?: Record<string, number> };
  // Legacy flat fields kept for older stored records.
  agreedName?: string | null;
  agreementCount?: number;
  consistent?: boolean;
  closeupAgrees?: boolean | null;
  locationValid?: boolean;
  needsSourceCheck?: boolean;
  rule?: string;
  reasons?: string[];
  failedChecks?: string[];
};

export type ReviewChecks = {
  gate?: {
    gatePassed?: boolean;
    reason?: string;
    topLabel?: string;
    topConfidence?: number;
    plantGate?: { passed?: boolean; reason?: string; matchingLabels?: string[]; threshold?: number };
  };
  sanitise?: { facesBlurred?: number; textBlurred?: number; error?: string };
  runs?: ModelRun[];
  closeup?: ModelRun | null;
  verification?: VerificationChecks;
  sourceCheck?: Record<string, unknown> | null;
  sourceCheckError?: Record<string, unknown> | null;
  route?: { decision?: string; reason?: string };
  error?: Record<string, unknown> | string | null;
};

export type ReviewSighting = {
  sightingId: string;
  species: string | null;
  status: string;
  createdAt: string;
  source: string;
  note: string;
  geohash5: string;
  lat?: number;
  lon?: number;
  hasCleanPhoto?: boolean;
  photoUrl?: string;
  checks?: ReviewChecks;
  reviewDecision?: string;
  reviewedBy?: string;
  reviewedAt?: string;
};

export type ReviewDecision = "confirm" | "correct" | "not_invasive";

export type CognitoSession = {
  idToken: string;
  accessToken: string;
  refreshToken?: string;
  email: string;
  expiresAt: number;
};

const apiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "";
const cognitoRegion = process.env.NEXT_PUBLIC_COGNITO_REGION ?? "ap-south-1";
const userPoolId = process.env.NEXT_PUBLIC_USER_POOL_ID ?? "";
const userPoolClientId = process.env.NEXT_PUBLIC_USER_POOL_CLIENT_ID ?? "";
const SESSION_KEY = "sanjeevini:reviewer-session";

export function reviewAuthConfigured(): boolean {
  return Boolean(apiBase && userPoolClientId && cognitoRegion);
}

export function reviewerConfigSummary() {
  return {
    hasApi: Boolean(apiBase),
    hasPoolId: Boolean(userPoolId),
    hasClientId: Boolean(userPoolClientId),
    region: cognitoRegion,
  };
}

export function loadReviewerSession(): CognitoSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CognitoSession;
    if (!parsed.idToken || !parsed.expiresAt || parsed.expiresAt < Date.now() + 30_000) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearReviewerSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export async function signInReviewer(email: string, password: string): Promise<CognitoSession> {
  if (!reviewAuthConfigured()) {
    throw new Error("Reviewer sign-in is not configured for this build yet.");
  }
  const endpoint = `https://cognito-idp.${cognitoRegion}.amazonaws.com/`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
    },
    body: JSON.stringify({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: userPoolClientId,
      AuthParameters: { USERNAME: email.trim(), PASSWORD: password },
    }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof data.message === "string" ? data.message : `Sign-in failed (${response.status})`;
    throw new Error(message);
  }
  if (data.ChallengeName === "NEW_PASSWORD_REQUIRED") {
    throw new Error("Temporary password must be changed once via AWS CLI or console before signing in.");
  }
  const auth = data.AuthenticationResult as Record<string, unknown> | undefined;
  if (!auth?.IdToken || !auth?.AccessToken) {
    throw new Error("Cognito did not return tokens.");
  }
  const expiresIn = typeof auth.ExpiresIn === "number" ? auth.ExpiresIn : 3600;
  const session: CognitoSession = {
    idToken: String(auth.IdToken),
    accessToken: String(auth.AccessToken),
    refreshToken: typeof auth.RefreshToken === "string" ? auth.RefreshToken : undefined,
    email: email.trim(),
    expiresAt: Date.now() + expiresIn * 1000,
  };
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Session remains in memory for the current tab.
  }
  return session;
}

async function reviewFetch<T>(path: string, idToken: string, init: RequestInit = {}): Promise<T> {
  if (!apiBase) throw new Error("NEXT_PUBLIC_API_URL is not configured.");
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: idToken,
      ...init.headers,
    },
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof data.error === "string" ? data.error : typeof data.message === "string" ? data.message : `Review API returned ${response.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function listPendingReviews(idToken: string): Promise<ReviewSighting[]> {
  const result = await reviewFetch<{ items?: ReviewSighting[] }>("/review/pending", idToken);
  return result.items ?? [];
}

export async function getReviewDetail(idToken: string, sightingId: string): Promise<ReviewSighting> {
  return reviewFetch<ReviewSighting>(`/review/${encodeURIComponent(sightingId)}`, idToken);
}

export async function submitReviewDecision(
  idToken: string,
  sightingId: string,
  payload: { decision: ReviewDecision; correctedSpecies?: string; note?: string },
): Promise<{ sightingId: string; status: string; species: string | null; decision: ReviewDecision }> {
  return reviewFetch(`/review/${encodeURIComponent(sightingId)}`, idToken, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

