import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  DRAFT_STORAGE_KEY,
  createDelegationDraft,
  hasAcceptedAgreement,
  parseDelegationDraft,
  type DelegationDraft,
} from "./delegation-document";
import type { DelegationScenarioId } from "./delegation-fixtures";
import { saveReviewedJob } from "./night/jobs";
import { clearNight } from "./night/record";
import { nightDraftKey, nightRunKey, overnightPath } from "./overnight-plan";

function key(night: boolean) {
  return night ? nightDraftKey : DRAFT_STORAGE_KEY;
}
function clearDraft(night: boolean) {
  if (night) clearNight();
  else sessionStorage.removeItem(DRAFT_STORAGE_KEY);
}

type Session =
  | { state: "unavailable" }
  | { state: "invalid"; hasNightDraft: boolean }
  | { state: "loaded"; draft: DelegationDraft | null; hasNightDraft: boolean };

function loadSession(night: boolean, search: string): Session {
  if (typeof window === "undefined") return { state: "loaded", draft: null, hasNightDraft: false };
  try {
    const raw = sessionStorage.getItem(key(night));
    const draft = parseDelegationDraft(raw);
    const hasNightDraft = (night ? raw : sessionStorage.getItem(nightDraftKey)) !== null;
    if (
      (raw !== null && (!draft || (draft.scenarioId === "overnight") !== night)) ||
      (draft &&
        draft.acceptedCount === draft.stages.length &&
        draft.editingHistorical === null &&
        !hasAcceptedAgreement(draft)) ||
      (night && !draft && sessionStorage.getItem(nightRunKey) !== null)
    )
      return { state: "invalid", hasNightDraft };
    // CDP fixture shortcuts are only for development builds.
    const fixture =
      !night && import.meta.env.DEV ? new URLSearchParams(search).get("fixture") : null;
    const example =
      fixture === "radar" || fixture === "journey" || fixture === "venture" ? fixture : null;
    return {
      state: "loaded",
      draft: draft ?? (example ? createDelegationDraft(example) : null),
      hasNightDraft,
    };
  } catch {
    return { state: "unavailable" };
  }
}

type Start = { scenario: DelegationScenarioId; intent: string };

export function useDelegationEntry(night: boolean) {
  const navigate = useNavigate();
  const location = useLocation();
  const [session, setSession] = useState(() => loadSession(night, location.search));
  const [request, setRequest] = useState<Start | null>(null);
  const [entryError, setEntryError] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const initialDraft = session.state === "loaded" ? session.draft : null;
  const hasNightDraft = session.state !== "unavailable" && session.hasNightDraft;
  const seed = (location.state as { seedIntent?: unknown } | null)?.seedIntent;
  const [seedIntent, setSeedIntent] = useState(() =>
    !night && typeof seed === "string" ? seed.slice(0, 500) : "",
  );
  const retryRead = () => setSession(loadSession(night, location.search));
  const restart = () => {
    try {
      clearDraft(night);
    } catch {
      setClearFailed(true);
      return;
    }
    setSession({ state: "loaded", draft: null, hasNightDraft: !night && hasNightDraft });
    setClearFailed(false);
    setEntryError(false);
  };

  const consumed = useRef(false);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (night || session.state !== "loaded" || query.get("fresh") !== "1" || consumed.current)
      return;
    consumed.current = true;
    // A fresh navigation may replace a finished receipt only. Failed removal
    // leaves the restored review mounted, including its existing handoff.
    if (initialDraft?.acceptedCount === 3 && initialDraft.editingHistorical === null) restart();
    query.delete("fresh");
    navigate(
      { pathname: location.pathname, search: query.toString() },
      { replace: true, state: location.state },
    );
  }, [location, navigate, night, session.state, initialDraft]);

  function start(scenario: DelegationScenarioId, intent: string) {
    if (request || intent.trim().length < 2) return;
    // There is one overnight slot. A second request gets its own review.
    if (!night && scenario === "overnight" && !hasNightDraft) {
      navigate(overnightPath, { state: { intent } });
      return;
    }
    setRequest({
      scenario: !night && scenario === "overnight" ? "custom" : scenario,
      intent: intent.trim().slice(0, 500),
    });
    setEntryError(false);
  }

  useEffect(() => {
    if (!request) return;
    const timer = window.setTimeout(() => {
      const next = createDelegationDraft(request.scenario, request.intent);
      if (night) next.detailedReview = true;
      setRequest(null);
      try {
        sessionStorage.setItem(key(night), JSON.stringify(next));
      } catch {
        setEntryError(true);
        return;
      }
      setSeedIntent("");
      setSession({ state: "loaded", draft: next, hasNightDraft: night || hasNightDraft });
      if (window.scrollY > 0) window.scrollTo(0, 0);
    }, 520);
    return () => window.clearTimeout(timer);
  }, [request, night, hasNightDraft]);
  const phase = request ? "drafting" : entryError ? "error" : "entry";
  return {
    session,
    initialDraft,
    hasNightDraft,
    clearFailed,
    seedIntent: seedIntent.trim() !== initialDraft?.intent ? seedIntent : "",
    retryRead,
    restart,
    start,
    cancel: () => setRequest(null),
    phase,
  } as const;
}

// Edits remain in memory when autosave fails. Irreversible transitions instead
// save first and only publish the new snapshot to React after it was accepted.
export function useReviewDraft(initial: DelegationDraft, night: boolean) {
  const [draft, setDraft] = useState(initial);
  const [saveFailed, setSaveFailed] = useState(false);
  const persisted = useRef(initial);
  function autosave() {
    if (draft === persisted.current) return;
    try {
      sessionStorage.setItem(key(night), JSON.stringify(draft));
      persisted.current = draft;
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }
  useEffect(autosave, [draft, night]);

  function commit(next: DelegationDraft, final = false) {
    try {
      if (final && !night) next = { ...next, jobId: saveReviewedJob(next) };
      else sessionStorage.setItem(key(night), JSON.stringify(next));
    } catch {
      return false;
    }
    persisted.current = next;
    setSaveFailed(false);
    setDraft(next);
    return true;
  }
  return { draft, setDraft, saveFailed, commit, retrySave: autosave };
}
