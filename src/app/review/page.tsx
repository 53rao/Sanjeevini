"use client";

/* eslint-disable @next/next/no-img-element -- presigned S3 GET URLs are short-lived dynamic images. */
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import {
  clearReviewerSession,
  getReviewDetail,
  listPendingReviews,
  loadReviewerSession,
  reviewAuthConfigured,
  reviewerConfigSummary,
  signInReviewer,
  submitReviewDecision,
  type CognitoSession,
  type ReviewDecision,
  type ReviewSighting,
} from "@/lib/review-api";

const REASON_LABELS: Record<string, string> = {
  consistency: "Model runs did not reach 2/3 agreement on a species",
  listMatch: "Species is not in the regional invasive list",
  species_not_approved: "Species needs corpus approval before auto-pinning",
  closeup: "Close-up photo did not agree with the main photo",
  location: "Coordinates are outside the coastal Karnataka bounds",
};

function getFailedChecks(sighting: ReviewSighting | null): string[] {
  if (!sighting?.checks) return [];
  const failed: string[] = [];
  const checks = sighting.checks;
  const v = checks.verification;
  const gate = checks.gate;
  if (gate?.gatePassed === false || gate?.plantGate?.passed === false) {
    failed.push(gate.reason || gate.plantGate?.reason || "Photo gate failed");
  }
  if (checks.sanitise?.error) {
    failed.push(`Sanitise failed: ${checks.sanitise.error}`);
  }
  if (Array.isArray(v?.failedChecks)) {
    failed.push(...v.failedChecks.map((reason) => REASON_LABELS[reason] ?? reason));
  }
  if (Array.isArray(v?.reasons)) {
    failed.push(...v.reasons.map((reason) => REASON_LABELS[reason] ?? reason));
  }
  if (v?.consistent === false || v?.consistency?.passed === false) {
    failed.push(REASON_LABELS.consistency);
  }
  if (v?.listMatch?.passed === false) {
    failed.push(REASON_LABELS.listMatch);
  }
  if (v?.listMatch?.passed === true && v?.listMatch?.approved === false) {
    failed.push(REASON_LABELS.species_not_approved);
  }
  if (v?.closeupAgrees === false || v?.closeup?.passed === false) {
    failed.push(REASON_LABELS.closeup);
  }
  if (v?.locationValid === false || v?.location?.passed === false) {
    failed.push(REASON_LABELS.location);
  }
  if (checks.sourceCheckError) failed.push("External source check encountered an error");
  if (checks.error) {
    const errorText = typeof checks.error === "string"
      ? checks.error
      : typeof checks.error.Cause === "string" && checks.error.Cause
        ? `${String(checks.error.Error ?? "Pipeline error")}: ${checks.error.Cause}`
        : "Pipeline error routed this report to review";
    failed.push(errorText);
  }
  return [...new Set(failed.filter(Boolean))];
}

function checkOutcomes(sighting: ReviewSighting): Array<{ label: string; detail: string; passed: boolean | null }> {
  const v = sighting.checks?.verification;
  if (!v) return [];
  const consistencyPassed = v.consistency?.passed ?? (typeof v.consistent === "boolean" ? v.consistent : null);
  const listPassed = v.listMatch?.passed ?? null;
  const closeupProvided = v.closeup?.provided ?? (v.closeupAgrees !== null && v.closeupAgrees !== undefined);
  const closeupPassed = closeupProvided
    ? (v.closeup?.passed ?? (typeof v.closeupAgrees === "boolean" ? v.closeupAgrees : null))
    : null;
  const locationPassed = v.location?.passed ?? (typeof v.locationValid === "boolean" ? v.locationValid : null);
  return [
    {
      label: "Agreement",
      detail: typeof v.consistency?.agreementCount === "number"
        ? `${v.consistency.agreementCount}/3 runs agreed`
        : "3-run consensus check",
      passed: consistencyPassed,
    },
    {
      label: "Regional corpus",
      detail: v.listMatch?.corpusStatus || (listPassed ? "Matched" : "Not matched"),
      passed: listPassed === null ? null : listPassed && v.listMatch?.approved !== false,
    },
    {
      label: "Close-up",
      detail: closeupPassed === null ? "Not provided" : closeupPassed ? "Agrees with main" : "Disagrees",
      passed: closeupPassed,
    },
    {
      label: "Location",
      detail: locationPassed === null ? "No coordinates" : locationPassed ? "Inside coastal Karnataka" : "Outside bounds",
      passed: locationPassed,
    },
  ];
}

function isOverdue(createdAt: string): boolean {
  if (!createdAt) return false;
  const parsed = new Date(createdAt).getTime();
  return Number.isFinite(parsed) && Date.now() - parsed > 24 * 60 * 60 * 1000;
}

function ReviewerWorkspace() {
  const searchParams = useSearchParams();
  const initialId = searchParams.get("id") ?? "";

  const [session, setSession] = useState<CognitoSession | null>(() => (typeof window === "undefined" ? null : loadReviewerSession()));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const [pending, setPending] = useState<ReviewSighting[]>([]);
  const [selectedId, setSelectedId] = useState(initialId);
  const [detail, setDetail] = useState<ReviewSighting | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(Boolean(initialId));
  const [feedback, setFeedback] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [correctedSpecies, setCorrectedSpecies] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const configured = reviewAuthConfigured();
  const config = useMemo(() => reviewerConfigSummary(), []);

  const loadQueue = useCallback(async (activeSession: CognitoSession) => {
    setLoadingList(true);
    try {
      const items = await listPendingReviews(activeSession.idToken);
      setPending(items);
      setSelectedId((current) => current || initialId || items[0]?.sightingId || "");
    } catch (error) {
      setFeedback({ tone: "error", text: error instanceof Error ? error.message : "Could not load pending reviews." });
    } finally {
      setLoadingList(false);
    }
  }, [initialId]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void listPendingReviews(session.idToken)
      .then((items) => {
        if (cancelled) return;
        setPending(items);
        setSelectedId((current) => current || initialId || items[0]?.sightingId || "");
      })
      .catch((error) => {
        if (!cancelled) {
          setFeedback({ tone: "error", text: error instanceof Error ? error.message : "Could not load pending reviews." });
        }
      });
    return () => { cancelled = true; };
  }, [session, initialId]);

  useEffect(() => {
    if (!session || !selectedId) return;
    let cancelled = false;
    void getReviewDetail(session.idToken, selectedId)
      .then((item) => {
        if (cancelled) return;
        setDetail(item);
        setCorrectedSpecies(item.species ?? "");
        setReviewNote("");
        setLoadingDetail(false);
      })
      .catch((error) => {
        if (!cancelled) {
          setDetail(null);
          setLoadingDetail(false);
          setFeedback({ tone: "error", text: error instanceof Error ? error.message : "Could not load sighting details." });
        }
      });
    return () => { cancelled = true; };
  }, [session, selectedId]);

  async function handleSignIn(event: FormEvent) {
    event.preventDefault();
    setAuthError("");
    setAuthBusy(true);
    try {
      const next = await signInReviewer(email, password);
      setSession(next);
      setPassword("");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  function handleSignOut() {
    clearReviewerSession();
    setSession(null);
    setPending([]);
    setDetail(null);
    setSelectedId("");
  }

  async function handleDecision(decision: ReviewDecision) {
    if (!session || !detail) return;
    if (decision === "correct" && !correctedSpecies.trim()) {
      setFeedback({ tone: "error", text: "Enter the corrected scientific name before saving." });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const result = await submitReviewDecision(session.idToken, detail.sightingId, {
        decision,
        correctedSpecies: decision === "correct" ? correctedSpecies.trim() : undefined,
        note: reviewNote.trim() || undefined,
      });
      setFeedback({
        tone: "ok",
        text: `Saved as ${result.status}${result.species ? ` (${result.species})` : ""}. Map refresh queued.`,
      });
      setPending((items) => {
        const next = items.filter((item) => item.sightingId !== detail.sightingId);
        setSelectedId(next[0]?.sightingId ?? "");
        return next;
      });
    } catch (error) {
      setFeedback({ tone: "error", text: error instanceof Error ? error.message : "Could not save review decision." });
    } finally {
      setSubmitting(false);
    }
  }

  const visibleDetail = selectedId ? detail : null;
  const failedChecks = getFailedChecks(visibleDetail);
  const outcomes = visibleDetail ? checkOutcomes(visibleDetail) : [];
  const runs = visibleDetail?.checks?.runs ?? [];
  const closeup = visibleDetail?.checks?.closeup;
  const mapHref = visibleDetail?.lat !== undefined && visibleDetail?.lon !== undefined
    ? `https://www.openstreetmap.org/?mlat=${visibleDetail.lat}&mlon=${visibleDetail.lon}#map=15/${visibleDetail.lat}/${visibleDetail.lon}`
    : null;

  return (
    <main className="min-h-dvh bg-[#F3F5F2] text-[#181A16]">
      <header className="border-b border-[#DCE2D8] bg-white/90 px-4 py-3 backdrop-blur-md sm:px-8">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center rounded-full border border-[#DCE2D8] bg-[#F3F5F2] px-4 text-xs font-semibold text-[#181A16] no-underline transition hover:bg-[#E7ECE4]"
            >
              Field map
            </Link>
            <div>
              <h1 className="font-primary m-0 text-xl font-semibold text-[#181A16] sm:text-2xl">
                Reviewer Queue
              </h1>
              <p className="font-secondary m-0 text-xs text-[#606A5E]">
                Sanjeevini · Dakshina Kannada
              </p>
            </div>
          </div>

          {session && (
            <div className="flex items-center gap-3">
              <span className="hidden text-xs font-medium text-[#526051] sm:inline">{session.email}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-11 rounded-full border border-[#DCE2D8] bg-white px-4 text-xs font-semibold text-[#181A16] transition hover:bg-[#F3F5F2]"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8 sm:py-8">
        {!session ? (
          <section className="mx-auto max-w-md rounded-[28px] border border-[#DCE2D8] bg-white p-6 shadow-[0_14px_38px_rgba(24,26,22,0.06)] sm:p-8">
            <h2 className="font-primary m-0 text-2xl font-semibold text-[#181A16]">
              Reviewer sign in
            </h2>
            <p className="font-secondary mt-2 text-sm text-[#5A6558]">
              Accounts are invite-only. Use the credentials created by your administrator in Cognito.
            </p>

            {!configured && (
              <div role="status" className="mt-4 rounded-2xl border border-[#D9822B]/40 bg-[#FDF3E7] p-4 text-xs leading-relaxed text-[#7A4310]">
                <strong className="block font-semibold">Cognito settings not configured</strong>
                Missing:{" "}
                {[
                  !config.hasApi && "NEXT_PUBLIC_API_URL",
                  !config.hasClientId && "NEXT_PUBLIC_USER_POOL_CLIENT_ID",
                ].filter(Boolean).join(", ") || "AuthStack outputs"}.
                Deploy <code className="font-mono">AuthStack</code> and rebuild with those values.
              </div>
            )}

            <form onSubmit={handleSignIn} className="mt-5 flex flex-col gap-4">
              <div>
                <label htmlFor="reviewer-email" className="mb-1.5 block text-xs font-semibold text-[#2A3328]">
                  Email
                </label>
                <input
                  id="reviewer-email"
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-12 w-full rounded-xl border border-[#CFD8CA] bg-[#F8FAF7] px-3.5 text-sm text-[#181A16] outline-none focus:border-[#2D7B1E]"
                  placeholder="reviewer@example.org"
                />
              </div>

              <div>
                <label htmlFor="reviewer-password" className="mb-1.5 block text-xs font-semibold text-[#2A3328]">
                  Password
                </label>
                <input
                  id="reviewer-password"
                  type="password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-12 w-full rounded-xl border border-[#CFD8CA] bg-[#F8FAF7] px-3.5 text-sm text-[#181A16] outline-none focus:border-[#2D7B1E]"
                  placeholder="Enter password"
                />
              </div>

              {authError && (
                <p role="alert" className="m-0 rounded-xl border border-[#C93B2B]/30 bg-[#FDECEA] px-3.5 py-2.5 text-xs font-medium text-[#8C2115]">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={authBusy || !configured}
                className="min-h-12 rounded-full bg-[#1F3F2B] px-5 text-sm font-semibold text-white transition hover:bg-[#173021] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {authBusy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          </section>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
            <aside className="flex flex-col gap-3 rounded-[26px] border border-[#DCE2D8] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between px-1">
                <h2 className="font-primary m-0 text-lg font-semibold text-[#181A16]">
                  Pending ({pending.length})
                </h2>
                <button
                  type="button"
                  onClick={() => void loadQueue(session)}
                  disabled={loadingList}
                  className="min-h-10 rounded-full border border-[#DCE2D8] px-3 text-xs font-semibold text-[#2B3B2D] hover:bg-[#F3F5F2] disabled:opacity-50"
                >
                  {loadingList ? "Refreshing…" : "Refresh"}
                </button>
              </div>

              {pending.length === 0 ? (
                <p className="m-0 rounded-2xl border border-dashed border-[#CFD8CA] bg-[#F8FAF7] p-5 text-sm text-[#606A5E]">
                  No pending sightings right now.
                </p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {pending.map((item) => {
                    const active = item.sightingId === selectedId;
                    return (
                      <li key={item.sightingId}>
                        <button
                          type="button"
                          onClick={() => {
                            if (item.sightingId !== selectedId) {
                              setLoadingDetail(true);
                              setFeedback(null);
                              setSelectedId(item.sightingId);
                            }
                          }}
                          aria-pressed={active}
                          className={`w-full rounded-2xl border p-3.5 text-left transition ${
                            active
                              ? "border-[#2D7B1E] bg-[#EEF5E9] shadow-sm"
                              : "border-[#E6ECE3] bg-[#FAFBF9] hover:bg-[#F1F5EE]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <strong className="font-primary truncate text-base font-semibold text-[#181A16]">
                              {item.species || "Unidentified plant"}
                            </strong>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              isOverdue(item.createdAt)
                                ? "bg-[#FDECEA] text-[#8C2115]"
                                : "bg-[#FDF3E7] text-[#9A4E09]"
                            }`}>
                              {isOverdue(item.createdAt) ? "Over 24h" : "Pending"}
                            </span>
                          </div>
                          <p className="m-0 mt-1 truncate font-mono text-[11px] text-[#606A5E]">
                            {item.sightingId}
                          </p>
                          <small className="mt-1 block text-[11px] text-[#717C6E]">
                            {item.createdAt ? new Date(item.createdAt).toLocaleString() : "Date unavailable"}
                          </small>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            <section className="flex flex-col gap-5 rounded-[26px] border border-[#DCE2D8] bg-white p-5 shadow-sm sm:p-7">
              {feedback && (
                <p
                  role="status"
                  className={`m-0 rounded-2xl px-4 py-3 text-sm font-medium ${
                    feedback.tone === "ok"
                      ? "border border-[#2D7B1E]/30 bg-[#EDF6EA] text-[#1F5614]"
                      : "border border-[#C93B2B]/30 bg-[#FDECEA] text-[#8C2115]"
                  }`}
                >
                  {feedback.text}
                </p>
              )}

              {loadingDetail ? (
                <p className="m-0 py-12 text-center text-sm text-[#606A5E]">Loading sighting details…</p>
              ) : !visibleDetail ? (
                <p className="m-0 py-12 text-center text-sm text-[#606A5E]">
                  Select a pending sighting from the queue to review.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E7ECE4] pb-4">
                    <div>
                      <h2 className="font-primary m-0 text-2xl font-semibold text-[#181A16] sm:text-3xl">
                        {visibleDetail.species || "Unidentified plant"}
                      </h2>
                      <p className="m-0 mt-1 text-xs text-[#606A5E]">
                        ID: <span className="font-mono">{visibleDetail.sightingId}</span> ·{" "}
                        {visibleDetail.createdAt ? new Date(visibleDetail.createdAt).toLocaleString() : "Date unavailable"}
                      </p>
                    </div>
                    {mapHref && (
                      <a
                        href={mapHref}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-11 items-center rounded-full border border-[#DCE2D8] bg-[#F3F5F2] px-4 text-xs font-semibold text-[#181A16] no-underline hover:bg-[#E7ECE4]"
                      >
                        View on OpenStreetMap ({visibleDetail.lat?.toFixed(4)}, {visibleDetail.lon?.toFixed(4)})
                      </a>
                    )}
                  </div>

                  <div className="grid gap-5 md:grid-cols-[minmax(0,320px)_1fr]">
                    <div className="overflow-hidden rounded-2xl border border-[#E1E7DD] bg-[#F3F5F2]">
                      {visibleDetail.photoUrl ? (
                        <img src={visibleDetail.photoUrl} alt={visibleDetail.species || "Sanitized field photo"} className="aspect-[4/3] size-full object-cover" />
                      ) : (
                        <div className="grid aspect-[4/3] place-items-center p-4 text-center text-xs text-[#6A7467]">
                          Sanitized photo unavailable (privacy stage may have blocked image exposure).
                        </div>
                      )}
                      {visibleDetail.note && (
                        <p className="m-0 border-t border-[#E1E7DD] bg-white p-3 text-xs text-[#434F41]">
                          <strong className="font-semibold">Reporter note:</strong> {visibleDetail.note}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col gap-3">
                      <h3 className="font-primary m-0 text-lg font-semibold text-[#181A16]">
                        Failed checks
                      </h3>
                      {failedChecks.length ? (
                        <ul className="m-0 flex list-none flex-col gap-2 p-0">
                          {failedChecks.map((reason) => (
                            <li
                              key={reason}
                              className="rounded-xl border border-[#D9822B]/35 bg-[#FDF3E7] px-3.5 py-2.5 text-xs font-medium text-[#7A4310]"
                            >
                              {reason}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="m-0 rounded-xl bg-[#EDF6EA] px-3.5 py-2.5 text-xs font-medium text-[#1F5614]">
                          No failed checks recorded.
                        </p>
                      )}
                      {outcomes.length > 0 && (
                        <dl className="m-0 grid grid-cols-2 gap-2">
                          {outcomes.map((outcome) => (
                            <div
                              key={outcome.label}
                              className={`rounded-xl border px-3 py-2 ${
                                outcome.passed === false
                                  ? "border-[#D9822B]/35 bg-[#FDF3E7]"
                                  : outcome.passed === true
                                    ? "border-[#B8D7AE] bg-[#F3FAF0]"
                                    : "border-[#E1E7DD] bg-[#F6F8F5]"
                              }`}
                            >
                              <dt className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#606A5E]">
                                {outcome.label}
                              </dt>
                              <dd className={`m-0 mt-0.5 text-[11px] font-semibold ${
                                outcome.passed === false
                                  ? "text-[#7A4310]"
                                  : outcome.passed === true
                                    ? "text-[#1F5614]"
                                    : "text-[#4B5649]"
                              }`}>
                                {outcome.detail}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="font-primary m-0 mb-3 text-lg font-semibold text-[#181A16]">
                      Model runs ({runs.length})
                    </h3>
                    {runs.length ? (
                      <div className="grid gap-3 md:grid-cols-3">
                        {runs.map((run, index) => (
                          <article key={index} className="rounded-2xl border border-[#E1E7DD] bg-[#FAFBF9] p-4">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-[#606A5E]">
                                Run {(run.runIndex ?? index) + 1}
                              </span>
                              <span className="rounded-full bg-[#E8EFE3] px-2.5 py-0.5 text-[11px] font-bold text-[#264622]">
                                {typeof run.confidence === "number" ? `${Math.round(run.confidence * 100)}%` : "—"}
                              </span>
                            </div>
                            <h4 className="font-primary m-0 mt-2 text-base font-semibold italic text-[#181A16]">
                              {run.scientificName || "No species returned"}
                            </h4>
                            {run.reasoning && (
                              <p className="m-0 mt-2 text-xs leading-relaxed text-[#4B5649]">{run.reasoning}</p>
                            )}
                            {Array.isArray(run.visibleFeatures) && run.visibleFeatures.length > 0 && (
                              <p className="m-0 mt-2 text-[11px] text-[#667164]">
                                Features: {run.visibleFeatures.join(", ")}
                              </p>
                            )}
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className="m-0 text-xs text-[#606A5E]">No identification runs recorded for this report.</p>
                    )}

                    {closeup && (
                      <div className="mt-3 rounded-2xl border border-[#E1E7DD] bg-[#F6F8F5] p-4 text-xs text-[#384436]">
                        <strong className="font-semibold">Close-up run:</strong>{" "}
                        <span className="font-primary italic">{closeup.scientificName || "Unidentified"}</span>
                        {closeup.reasoning ? ` — ${closeup.reasoning}` : ""}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-[#E7ECE4] pt-5">
                    <h3 className="font-primary m-0 mb-3 text-lg font-semibold text-[#181A16]">
                      Decision
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="corrected-species" className="mb-1.5 block text-xs font-semibold text-[#2A3328]">
                          Corrected scientific name (for Correct)
                        </label>
                        <input
                          id="corrected-species"
                          type="text"
                          value={correctedSpecies}
                          onChange={(event) => setCorrectedSpecies(event.target.value)}
                          placeholder="e.g. Lantana camara"
                          className="h-12 w-full rounded-xl border border-[#CFD8CA] bg-[#F8FAF7] px-3.5 text-sm text-[#181A16] outline-none focus:border-[#2D7B1E]"
                        />
                      </div>
                      <div>
                        <label htmlFor="reviewer-note" className="mb-1.5 block text-xs font-semibold text-[#2A3328]">
                          Reviewer note (optional)
                        </label>
                        <input
                          id="reviewer-note"
                          type="text"
                          value={reviewNote}
                          onChange={(event) => setReviewNote(event.target.value)}
                          placeholder="Basis for confirmation or correction"
                          className="h-12 w-full rounded-xl border border-[#CFD8CA] bg-[#F8FAF7] px-3.5 text-sm text-[#181A16] outline-none focus:border-[#2D7B1E]"
                        />
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleDecision("confirm")}
                        className="min-h-12 flex-1 rounded-full bg-[#1F3F2B] px-5 text-sm font-semibold text-white transition hover:bg-[#173021] disabled:opacity-50"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleDecision("correct")}
                        className="min-h-12 flex-1 rounded-full bg-[#C2E62D] px-5 text-sm font-bold text-[#141712] transition hover:bg-[#B4DA1E] disabled:opacity-50"
                      >
                        Correct
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleDecision("not_invasive")}
                        className="min-h-12 flex-1 rounded-full border border-[#C93B2B]/40 bg-[#FDECEA] px-5 text-sm font-semibold text-[#8C2115] transition hover:bg-[#FADAD6] disabled:opacity-50"
                      >
                        Not invasive
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

export default function ReviewPage() {
  return (
    <Suspense fallback={<main className="min-h-dvh bg-[#F3F5F2] p-8 text-sm text-[#606A5E]">Loading reviewer queue…</main>}>
      <ReviewerWorkspace />
    </Suspense>
  );
}
