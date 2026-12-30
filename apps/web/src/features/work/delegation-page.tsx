import { ReviewDisclosure, ReviewMarkdown } from "./delegation-markdown";
import { overnight } from "./overnight-plan";
import { OvernightAgreement } from "./overnight-agreement";
import { DelegationAgreement } from "./delegation-agreement";
import { useDelegationEntry, useReviewDraft } from "./delegation-session";
import "./delegation.css";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CornerUpLeft,
  MessageSquare,
  PenLine,
  Plus,
  Square,
  WandSparkles,
} from "lucide-react";
import { Renderer, JSONUIProvider } from "@json-render/react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useReviewNotes } from "./delegation-notes";
import { DelegationCommentPanel, SelectionAction } from "./delegation-comments";
import DelegationIntentEntry from "./delegation-intent-entry";
import ConfirmDialog from "../../components/mira-design/ConfirmDialog";
import { StepIndicator } from "../../components/mira-design/StepIndicator";
import { ModalShell } from "../../components/mira-design/Modal";
import { Navigate, useLocation, useNavigate } from "react-router";
import { delegationRegistry } from "./delegation-catalog";
import { findPreviewArtifact, parsePreviewScenario } from "./fixture-data";
import { createFixtureRevisionProposal, revisionPreviewLines } from "./delegation-revision-fixture";
import type { RevisionCandidate } from "./delegation-revision-poc";
import {
  MAX_DOCUMENT_LENGTH,
  type DelegationDraft,
  stageReady,
  acceptDocumentStage,
  alignDocumentAgreement,
  beginHistoricalEdit,
  cancelHistoricalEdit,
  changeDocumentConfig,
  changeDocumentMarkdown,
  createDelegationDraft,
  isAgreementConsistent,
  submitHistoricalRevision,
} from "./delegation-document";
import {
  buildDelegationSpec,
  delegationScenarios,
  type DelegationScenario,
  type DelegationScenarioId,
  type DelegationStage,
} from "./delegation-fixtures";

import type { ReviewDocumentHandle } from "./delegation-review-document";

const DelegationReviewDocument = lazy(() => import("./delegation-review-document"));
const DelegationDiffReview = lazy(() => import("./delegation-diff-review"));
function LiveReviewCanvas({
  scenario,
  stage,
  revision,
  streamStep,
  readonly,
}: {
  scenario: DelegationScenario;
  stage: DelegationStage;
  revision: number;
  streamStep: number;
  readonly: boolean;
}) {
  const spec = useMemo(
    () => buildDelegationSpec(scenario, stage, revision, streamStep),
    [scenario, stage, revision, streamStep],
  );
  return (
    <div className="delegation-generated" aria-label="动态需求确认">
      <div className="delegation-section-caption">
        <span>确认与调整</span>
        <span>与正文共用一份草稿</span>
      </div>
      <div
        className={readonly ? "delegation-generated-readonly" : ""}
        aria-readonly={readonly}
        inert={readonly}
      >
        <Renderer spec={spec} registry={delegationRegistry} />
      </div>
    </div>
  );
}

function ReviewSurface({
  scenario,
  stage,
  revision,
  streamStep,
  readonly,
  config,
  onConfigChange,
}: {
  scenario: DelegationScenario;
  stage: DelegationStage;
  revision: number;
  streamStep: number;
  readonly: boolean;
  config: Record<string, string | boolean>;
  onConfigChange: (changes: Array<{ path: string; value: unknown }>) => void;
}) {
  return (
    <JSONUIProvider
      registry={delegationRegistry}
      initialState={{ config }}
      onStateChange={onConfigChange}
    >
      <LiveReviewCanvas
        scenario={scenario}
        stage={stage}
        revision={revision}
        streamStep={streamStep}
        readonly={readonly}
      />
    </JSONUIProvider>
  );
}

function parseReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "/";
  if (value.startsWith("/new")) return "/";
  return value;
}

export default function DelegationPage({ night = false }: { night?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [discardInvalid, setDiscardInvalid] = useState(false);
  const {
    session,
    initialDraft,
    hasNightDraft,
    seedIntent,
    retryRead,
    clearFailed,
    restart,
    start,
    cancel,
    phase,
  } = useDelegationEntry(night);
  const returnTo = parseReturnTo((location.state as { returnTo?: unknown } | null)?.returnTo);
  // Only a known, explicitly opened Fixture artifact may seed this local demo.
  // The title is not the artifact's body, and this grants no access rights.
  const artifactMatch = returnTo.split("?")[0]?.match(/^\/artifacts\/([^/]+)$/);
  const activeSource = [location.search, returnTo.split("?")[1]].every(
    (search) => parsePreviewScenario(new URLSearchParams(search).get("scenario")) === "active",
  );
  const exampleArtifact =
    activeSource && artifactMatch ? findPreviewArtifact(artifactMatch[1]) : undefined;
  const initialIntent = (location.state as { intent?: unknown } | null)?.intent;
  if (!initialDraft) {
    return (
      <section
        className={
          "workspace-page-body delegation-page delegation-entry-page" +
          (night ? " night-entry" : "")
        }
        aria-label="交代工作原型"
      >
        <header className="delegation-header">
          <button type="button" className="delegation-back" onClick={() => navigate(returnTo)}>
            <ArrowLeft size={16} aria-hidden="true" /> 返回
          </button>
          <span className="delegation-prototype-label">交代工作 · 交互原型</span>
        </header>
        {session.state !== "loaded" ? (
          <>
            <p role="alert">
              {session.state === "invalid"
                ? "草稿记录不完整，原记录已保留。"
                : "无法读取草稿，请检查浏览器存储后重试。"}
            </p>
            <button className="delegation-text-action" type="button" onClick={retryRead}>
              重试读取
            </button>
            {session.state === "invalid" && (
              <>
                <button
                  className="delegation-text-action"
                  type="button"
                  onClick={() => setDiscardInvalid(true)}
                >
                  放弃损坏的记录
                </button>
                <ModalShell
                  open={discardInvalid}
                  title="恢复交代工作"
                  width={440}
                  footer={null}
                  onClose={() => setDiscardInvalid(false)}
                >
                  <ConfirmDialog
                    title="确认放弃无法读取的记录？"
                    description={
                      night
                        ? "将清除本标签页的晨报草稿和检查记录，无法撤销。"
                        : "将清除本标签页的这份草稿，无法撤销。已交代的其他工作仍保留。"
                    }
                    tone="warning"
                    cancelText="保留记录"
                    confirmText="确认放弃"
                    onCancel={() => setDiscardInvalid(false)}
                    onConfirm={restart}
                  />
                  {clearFailed && <p role="alert">未能清除记录，请检查浏览器存储权限。</p>}
                </ModalShell>
              </>
            )}
          </>
        ) : (
          <DelegationIntentEntry
            seedIntent={seedIntent}
            hasNightDraft={hasNightDraft}
            nightIntent={
              night
                ? typeof initialIntent === "string"
                  ? initialIntent
                  : overnight.intent
                : undefined
            }
            phase={phase}
            onStart={start}
            onCancel={cancel}
            exampleArtifact={exampleArtifact}
          />
        )}
      </section>
    );
  }
  return (
    <DelegationReview
      initial={initialDraft}
      night={night}
      returnTo={returnTo}
      hasNewIntent={!!seedIntent}
      startWithComment={night && new URLSearchParams(location.search).has("comment")}
      clearFailed={clearFailed}
      restart={restart}
    />
  );
}

type ReviewProps = {
  initial: DelegationDraft;
  night: boolean;
  returnTo: string;
  hasNewIntent: boolean;
  startWithComment: boolean;
  clearFailed: boolean;
  restart: () => void;
};

function DelegationReview({
  initial,
  night,
  returnTo,
  hasNewIntent,
  startWithComment,
  clearFailed,
  restart,
}: ReviewProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const [restartRequested, setRestartRequested] = useState(false);
  const { draft, setDraft, saveFailed, commit, retrySave } = useReviewDraft(initial, night);
  const [saveError, setSaveError] = useState("");
  function save(next: DelegationDraft, error: string, final = false) {
    if (!commit(next, final)) {
      setSaveError(error);
      return false;
    }
    setSaveError("");
    return true;
  }
  const scenarioId = draft.scenarioId;
  const [stage, setStage] = useState<DelegationStage>(
    () =>
      draft.editingHistorical ??
      (draft.acceptedCount === 3 ? 2 : (draft.acceptedCount as DelegationStage)),
  );
  const [timelineOpen, setTimelineOpen] = useState(false);

  const [revision, setRevision] = useState(0);
  const [streamStep, setStreamStep] = useState(0);
  const [preview, setPreview] = useState<RevisionCandidate | null>(null);
  const streaming = preview !== null;
  const [preparingRevision, setPreparingRevision] = useState(false);
  const [candidate, setCandidate] = useState<RevisionCandidate | null>(null);
  const revisionEngineRef = useRef<typeof import("./delegation-revision-poc") | null>(null);
  const revisionRequestRef = useRef(0);
  const [message, setNotice] = useState("");
  function setMessage(text: string) {
    setSaveError("");
    setNotice(text);
  }

  useEffect(
    () => () => {
      revisionRequestRef.current += 1;
    },
    [],
  );
  const editorRef = useRef<ReviewDocumentHandle>(null);
  const [editingBody, setEditingBody] = useState(false);
  const [providerEpoch, setProviderEpoch] = useState(0);
  const demoFinished =
    draft.acceptedCount === draft.stages.length && draft.editingHistorical === null;
  const [pendingScenario, setPendingScenario] = useState<DelegationScenarioId | null>(null);
  const scenario = delegationScenarios[scenarioId];

  const acceptedCount = draft.acceptedCount;
  const record = draft.stages[stage];
  const historicStage = stage < acceptedCount;
  const historical = historicStage && draft.editingHistorical !== stage;
  const revisingHistory = draft.editingHistorical === stage;
  const previewing = streaming || preparingRevision || candidate !== null;
  const readOnly = previewing || historical;
  const canReviewStage = (index: number) =>
    index <= acceptedCount && !previewing && !editingBody && draft.editingHistorical === null;
  const notes = useReviewNotes({
    draft,
    stage,
    candidate,
    editingBody,
    startWithComment,
    locked: readOnly,
    setDraft,
    setMessage,
  });
  const {
    pending,
    pendingStage,
    commentsOpen,
    openComments,
    closeComments,
    currentComments,
    unresolved,
    sourceCommentId,
    sourceVersion,
    sourceSnapshot,
    sourceComment,
    closeSource,
  } = notes;
  const consistent = isAgreementConsistent(draft, stage);
  const [approvedDraft, setApprovedDraft] = useState<typeof draft | null>(null);
  const configReadOnly = !!pending?.anchor || readOnly || editingBody;
  const canRevise = !draft.pendingComment && !readOnly && !editingBody && !saveFailed && consistent;
  const canAccept =
    canRevise &&
    unresolved === 0 &&
    stage === acceptedCount &&
    !demoFinished &&
    stageReady(draft, stage) &&
    (!night || stage !== 2 || approvedDraft === draft);
  useEffect(() => {
    if (demoFinished) return;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [stage, demoFinished]);
  const renderedBody = candidate?.preview.markdown ?? record.markdown;
  const latestReviewSource = record.reviewHistory?.at(-1) ?? null;
  const diffSource =
    candidate?.baseline ?? (streaming || preparingRevision ? null : latestReviewSource);
  const diffResult = candidate?.preview ?? record;
  const hasDraftProgress =
    previewing ||
    acceptedCount > 0 ||
    !!draft.pendingComment ||
    draft.comments.length > 0 ||
    draft.editingHistorical !== null ||
    draft.stages.some((item) => item.revision > 0);

  const stageCount = scenario.stages.length;
  const finalStageIndex = stageCount - 1;
  const currentStageState =
    preparingRevision || streaming
      ? "正在准备演示修订"
      : candidate
        ? "修订候选 · 待你核对"
        : revisingHistory
          ? "正在修改历史阶段"
          : historical
            ? "已接受 · 只读"
            : "待你审阅";
  const jobPath =
    !night && demoFinished && draft.jobId ? "/?job=" + encodeURIComponent(draft.jobId) : null;
  const timelineSteps = [
    ...scenario.stages.map((label, index) => ({
      step: index,
      label,
      marker: String(index + 1).padStart(2, "0"),
      description:
        index === stage
          ? currentStageState
          : index < acceptedCount
            ? "已接受"
            : index === acceptedCount
              ? "待你审阅"
              : "等待前一阶段",
      completed: index < acceptedCount,
      disabled: !canReviewStage(index),
    })),
    {
      step: stageCount,
      label: "长期托管",
      marker: "∞",
      description: demoFinished ? "查看托管进度" : "最终确认后成立",
      completed: false,
      disabled: !jobPath,
    },
  ];

  useEffect(() => {
    if (!streaming) return;
    let next = 0;
    const timer = window.setInterval(() => {
      next += 1;
      setStreamStep(next);
      if (next >= 3) {
        window.clearInterval(timer);
        setCandidate(preview);
        setPreview(null);
        setMessage("演示修订已生成。先查看差异，再决定采用或放弃。");
      }
    }, 740);
    return () => window.clearInterval(timer);
  }, [preview, streaming, stage]);

  const setScenario = (next: DelegationScenarioId) => {
    if (!save(createDelegationDraft(next), "未能保存新情境，原稿仍保留。")) {
      setPendingScenario(null);
      return;
    }
    revisionRequestRef.current += 1;
    setPreparingRevision(false);
    setPreview(null);
    setCandidate(null);
    setStage(0);
    setTimelineOpen(false);
    notes.resetPanel();
    setRevision(0);
    setStreamStep(0);
    setEditingBody(false);
    setMessage("");
    setPendingScenario(null);
  };

  const requestScenario = (next: DelegationScenarioId) => {
    if (next === scenarioId) return;
    if (hasDraftProgress) {
      setPendingScenario(next);
      return;
    }
    setScenario(next);
  };

  const handleConfigChanges = (changes: Array<{ path: string; value: unknown }>) => {
    if (configReadOnly) return;
    setDraft((previous) =>
      changes.reduce((next, change) => {
        if (!change.path.startsWith("/config/")) return next;
        return changeDocumentConfig(
          next,
          stage,
          change.path.slice("/config/".length),
          change.value,
        );
      }, previous),
    );
  };

  const beginRevision = async () => {
    if (!canRevise) return;
    const request = ++revisionRequestRef.current;
    setPreparingRevision(true);
    setMessage("");
    // On narrow screens, the bottom review sheet otherwise covers the actual
    // proposed document. Preserve desktop's side-by-side review rail.
    if (window.matchMedia?.("(max-width: 700px)").matches) closeComments(false);
    setEditingBody(false);
    notes.resetSelection();
    setStreamStep(0);
    try {
      // Keep the ProseMirror proposal engine out of /new's first-load bundle.
      const engine = await import("./delegation-revision-poc");
      if (revisionRequestRef.current !== request) return;
      revisionEngineRef.current = engine;
      const prepared = engine.prepareRevision(draft, createFixtureRevisionProposal(draft, stage));
      setPreparingRevision(false);
      if (!prepared.ok) {
        setMessage("无法准备修订候选：" + prepared.reason + "。请核实当前草稿。");
        return;
      }
      setPreview(prepared);
    } catch {
      if (revisionRequestRef.current !== request) return;
      setPreparingRevision(false);
      setMessage("本地演示修订模块加载失败；原稿和批注均未改变。");
    }
  };

  const stopRevision = () => {
    revisionRequestRef.current += 1;
    setPreparingRevision(false);
    setPreview(null);
    setStreamStep(0);
    setCandidate(null);
    setMessage("生成已中止；保留此前正文和批注，未接受不完整版本。");
  };

  const discardRevision = () => {
    setCandidate(null);
    setStreamStep(0);
    setMessage("已放弃修订候选；原稿和批注均未修改。");
  };

  const adoptRevision = () => {
    // Retrying a failed save is allowed; the source draft stays unmodified
    // until sessionStorage accepts the new revision.
    if (!candidate || streaming || preparingRevision || !revisionEngineRef.current) return;
    const result = revisionEngineRef.current.commitRevision(draft, candidate);
    if (!result.ok) {
      setCandidate(null);
      setMessage("草稿或批注已发生变化（" + result.reason + "），请重新生成候选。");
      return;
    }
    if (!save(result.proposedDraft, "无法保存修订。原稿保持不变，请检查浏览器存储状态。")) return;
    setCandidate(null);
    setStreamStep(0);
    setRevision((previous) => previous + 1);
    setProviderEpoch((previous) => previous + 1);
    notes.resetSelection();
    setMessage("已采用本地演示修订，旧版本已保留。批注仍须由你逐条确认。");
  };

  const accept = () => {
    if (!canAccept) return;
    const accepted = acceptDocumentStage(draft, stage);
    if (accepted === draft) return;
    if (
      !save(
        accepted,
        stage === finalStageIndex
          ? "未能保存委托，仍保留在待审阶段。请检查浏览器存储后重试。"
          : "未能保存本阶段，仍保留在待审阶段。请重试。",
        stage === finalStageIndex,
      )
    )
      return;
    notes.resetSelection();
    if (stage === finalStageIndex) {
      setMessage(`${stageCount} 个阶段已经验收（演示），没有创建真实任务，也没有启动执行。`);
      return;
    }
    setStage((stage + 1) as DelegationStage);
    setRevision(0);
    setStreamStep(0);
    setEditingBody(false);
    setMessage("");
  };

  const reviewStage = (target: DelegationStage) => {
    if (!canReviewStage(target)) return;
    setStage(target);
    setRevision(0);
    setStreamStep(0);
    setEditingBody(false);
    notes.resetPanel();
    setTimelineOpen(false);
    setMessage("");
  };

  const startHistoricalRevision = () => {
    if (draft.pendingComment || previewing || !historical) return;
    if (!save(beginHistoricalEdit(draft, stage), "未能保存修改草稿，仍保留原验收版本。")) return;
    setMessage("历史验收仍然有效。只有提交修改才会要求本阶段及后续阶段重新验收。");
  };

  const cancelHistoricalRevision = () => {
    if (!save(cancelHistoricalEdit(draft), "未能放弃修改，请重试。")) return;
    setProviderEpoch((value) => value + 1);
    setEditingBody(false);
    setMessage("已放弃本次历史修改草稿，原验收版本保持不变。");
  };

  const submitHistorical = () => {
    if (!canRevise || !revisingHistory) return;
    if (!save(submitHistoricalRevision(draft), "未能保存历史修改，请重试。")) return;
    setEditingBody(false);
    setMessage("历史修改已提交，本阶段与后续阶段需要依次重新验收。旧版本仍可追溯。");
  };

  if (night && demoFinished) {
    return <Navigate to="/?night=progress" replace />;
  }

  return (
    <section
      className={
        night
          ? "workspace-page-body delegation-page night-review"
          : "workspace-page-body delegation-page"
      }
      aria-label="交代工作原型"
    >
      <header className="delegation-header">
        <button type="button" className="delegation-back" onClick={() => navigate(returnTo)}>
          <ArrowLeft size={16} aria-hidden="true" /> 返回
        </button>
        <div className="delegation-header-actions">
          <button
            type="button"
            className="delegation-text-action"
            onClick={() => (jobPath ? restart() : setRestartRequested(true))}
          >
            <Plus size={14} aria-hidden="true" /> 新交代
          </button>
          <span className="delegation-prototype-label">交代工作 · 交互原型</span>
        </div>
      </header>

      {!night && (
        <div className="delegation-introduction">
          <div>
            <p className="delegation-eyebrow">Make room for what matters.</p>
            <h1>交代一件值得持续完成的事</h1>
            <p>从你的意图开始。Mira 先整理需求，你再审阅、批注和决定。</p>
          </div>
        </div>
      )}

      {hasNewIntent && !demoFinished && (
        <p className="delegation-inline-message" role="status">
          已恢复上次未完成的审阅。新输入的内容已保留，点「新交代」可切换到新委托。
        </p>
      )}
      {!night && scenarioId !== "custom" ? (
        <div className="delegation-scenarios" aria-label="试用不同委托情境">
          <span>体验一种工作</span>
          {(["radar", "journey", "venture"] as const).map((id) => (
            <button
              type="button"
              key={id}
              className={
                id === scenarioId ? "delegation-scenario is-active" : "delegation-scenario"
              }
              aria-pressed={id === scenarioId}
              onClick={() => requestScenario(id)}
            >
              {delegationScenarios[id].label}
            </button>
          ))}
        </div>
      ) : null}

      <div className={commentsOpen ? "delegation-layout has-comments" : "delegation-layout"}>
        <article className="delegation-paper" aria-label="需求审阅画布">
          <button
            type="button"
            className="delegation-compact-progress"
            onClick={() => setTimelineOpen(!timelineOpen)}
            aria-expanded={timelineOpen}
          >
            <span>
              阶段 {stage + 1} / {stageCount} · {scenario.stages[stage]}
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          {timelineOpen ? (
            <nav className="delegation-compact-steps" aria-label="需求阶段">
              {scenario.stages.map((label, index) => (
                <button
                  key={label}
                  type="button"
                  disabled={!canReviewStage(index)}
                  onClick={() => reviewStage(index as DelegationStage)}
                >
                  {index + 1}. {label} {index < acceptedCount ? "✓" : ""}
                </button>
              ))}
            </nav>
          ) : null}
          <div className="delegation-paper-topline">
            {night && (
              <span className="night-mobile-caption">
                {stage === 0 ? "今晚看什么" : stage === 1 ? "多久看一次" : "明早交给谁"}
              </span>
            )}
            <StepIndicator
              className="delegation-paper-stage-viewport"
              ariaLabel="工作主时间轴"
              connectorWidth="clamp(52px, 6.8vw, 116px)"
              currentStep={demoFinished ? stageCount : stage}
              steps={timelineSteps}
              onStepChange={(nextStep) => {
                if (nextStep >= stageCount) {
                  if (jobPath) navigate(jobPath);
                  return;
                }
                reviewStage(nextStep as DelegationStage);
              }}
            />
            <div className="delegation-topline-actions">
              <button
                type="button"
                className="delegation-comment-trigger"
                onClick={() => (commentsOpen ? closeComments() : openComments())}
                aria-label={unresolved ? "批注 · " + unresolved : "批注"}
                aria-expanded={commentsOpen}
                aria-controls="delegation-comments-panel"
                title={
                  currentComments.length ? "查看批注（" + currentComments.length + "）" : "查看批注"
                }
              >
                <MessageSquare size={16} aria-hidden="true" />
                {unresolved > 0 ? (
                  <span className="delegation-comment-count" aria-hidden="true">
                    {unresolved}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
          <div className="delegation-paper-content">
            <h2 ref={titleRef} tabIndex={-1} className="delegation-stage-context-title">
              {scenario.title}
              {night ? " · " + scenario.stages[stage] : ""}
            </h2>
            {pendingStage !== undefined && !commentsOpen && (
              <button
                type="button"
                className="delegation-text-action"
                onClick={() => (pending ? openComments() : reviewStage(pendingStage))}
              >
                <MessageSquare size={15} aria-hidden="true" />第 {pendingStage + 1}{" "}
                阶段有批注草稿，继续编辑
              </button>
            )}
            {night && stage === 0 && <p className="night-quote">{draft.intent}</p>}
            {night && stage === 1 && record.config["deadline"] === "pending" && (
              <p className="night-notice" role="alert">
                交付时间待确认。请选择明早的交付时间。
              </p>
            )}
            {night &&
              stage === 2 &&
              !stageReady(draft, stage) &&
              consistent &&
              unresolved === 0 && (
                <p className="night-notice" role="alert">
                  此前接受的约定有变化。请回看对应阶段，修改后重新接受。
                </p>
              )}
            {historical && acceptedCount < 3 && (
              <button
                className="delegation-text-action"
                type="button"
                onClick={() => reviewStage(acceptedCount as DelegationStage)}
              >
                回到待审阶段 <ArrowRight size={14} />
              </button>
            )}

            {diffSource ? (
              <Suspense
                fallback={
                  <p className="delegation-loading" role="status">
                    正在载入修订差异…
                  </p>
                }
              >
                <DelegationDiffReview
                  key={
                    scenarioId +
                    "-" +
                    stage +
                    "-" +
                    diffSource.revision +
                    "-" +
                    diffResult.revision +
                    "-" +
                    Boolean(candidate)
                  }
                  before={diffSource}
                  after={diffResult}
                  stage={stage}
                  scenarioId={scenarioId}
                  adopted={!candidate}
                  autoScroll={Boolean(candidate)}
                />
              </Suspense>
            ) : null}
            <div className="delegation-document-heading">
              <h3>工作说明</h3>
              {historical && !streaming ? (
                <button
                  type="button"
                  disabled={!!draft.pendingComment}
                  onClick={startHistoricalRevision}
                  className="delegation-text-action"
                >
                  <PenLine size={13} aria-hidden="true" /> 修改本阶段
                </button>
              ) : null}
              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    if (editingBody && !editorRef.current?.flush()) return;
                    notes.resetSelection();
                    setEditingBody(!editingBody);
                  }}
                  disabled={!!pending?.anchor && !editingBody}
                  className="delegation-text-action"
                >
                  <PenLine size={13} aria-hidden="true" />
                  {editingBody ? "完成编辑" : "修改正文"}
                </button>
              ) : null}
            </div>
            <Suspense fallback={<p className="delegation-loading">正在准备文档…</p>}>
              <div
                className="delegation-document-text"
                data-editing={editingBody}
                data-has-selection={notes.showSelection}
              >
                <DelegationReviewDocument
                  key={
                    scenarioId +
                    "-" +
                    stage +
                    "-" +
                    (editingBody
                      ? "edit"
                      : "read-" +
                        (candidate?.preview.revision ?? record.revision) +
                        "-" +
                        (candidate ? "preview" : "live") +
                        "-" +
                        historical)
                  }
                  editorRef={editorRef}
                  markdown={renderedBody}
                  editable={editingBody && !readOnly}
                  {...notes.editor}
                  version={{ stage, revision: candidate?.preview.revision ?? record.revision }}
                  onChange={(value) => {
                    if (candidate) return false;
                    if (value.length > MAX_DOCUMENT_LENGTH) {
                      setSaveError(`正文超过 ${MAX_DOCUMENT_LENGTH} 字符，请缩短后再完成编辑。`);
                      return false;
                    }
                    setSaveError("");
                    setDraft((previous) => changeDocumentMarkdown(previous, stage, value));
                    return true;
                  }}
                />
                <SelectionAction notes={notes} />
              </div>
            </Suspense>
            {record.history.length > 0 ? (
              <ReviewDisclosure
                className="delegation-history"
                summary={`历史验收版本 · ${record.history.length}`}
              >
                {record.history.map((snapshot, index) => (
                  <div className="delegation-history-version" key={index}>
                    <span>
                      已接受版本 {index + 1} · 修订 {snapshot.revision}
                    </span>
                    <ReviewMarkdown>{snapshot.markdown}</ReviewMarkdown>
                  </div>
                ))}
              </ReviewDisclosure>
            ) : null}
            {!consistent && !streaming ? (
              <div className="delegation-consistency-warning" role="alert">
                {night
                  ? "正文改动无法自动核对。请还原与控件一致的约定，再接受本阶段。原稿保留在修订历史中。"
                  : "正文中的「当前约定」与动态控件不一致，暂时不能接受本阶段。"}
                {!historical ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (editingBody && !editorRef.current?.flush()) return;
                      setDraft((previous) => alignDocumentAgreement(previous, stage));
                      setEditingBody(false);
                    }}
                  >
                    {night ? "按控件还原本阶段正文" : "按控件同步约定"}
                  </button>
                ) : null}
              </div>
            ) : null}
            <ReviewSurface
              key={
                scenarioId +
                "-" +
                stage +
                "-" +
                providerEpoch +
                "-" +
                (candidate?.preview.revision ?? record.revision)
              }
              scenario={scenario}
              stage={stage}
              revision={revision}
              streamStep={streamStep}
              readonly={configReadOnly}
              config={candidate?.preview.config ?? record.config}
              onConfigChange={handleConfigChanges}
            />
            {stage === 1 && record.config["frequency"] === "pending" && (
              <p className="night-notice" role="alert">
                频率待确认。请明确选择检查节奏。
              </p>
            )}
            {stage === 2 &&
              !previewing &&
              !editingBody &&
              (night ? (
                <>
                  <OvernightAgreement
                    draft={draft}
                    review={reviewStage}
                    checked={approvedDraft === draft}
                    onCheck={(ok) => setApprovedDraft(ok ? draft : null)}
                  />
                  <p className="night-hint">本次只使用模拟材料，免费演示，不调用付费模型。</p>
                </>
              ) : (
                <DelegationAgreement draft={draft} review={reviewStage} />
              ))}

            {preparingRevision || streaming ? (
              <div className="delegation-streaming" role="status">
                <WandSparkles size={15} aria-hidden="true" />
                <div>
                  {preparingRevision
                    ? "正在载入本地演示修订模块…"
                    : "正在准备正文与字段的演示差异 · " + Math.min(streamStep + 1, 3) + "/3"}
                  {preview &&
                    revisionPreviewLines(preview)
                      .slice(0, streamStep)
                      .map((line) => <p key={line}>{line}</p>)}
                </div>
                <button type="button" onClick={stopRevision}>
                  <Square size={12} aria-hidden="true" /> 中止
                </button>
              </div>
            ) : null}
            {saveFailed && (
              <p role="alert" className="delegation-inline-message">
                <span>会话保存失败</span>，本次编辑仍在当前页面。
                <button className="delegation-text-action" type="button" onClick={retrySave}>
                  重试保存
                </button>
              </p>
            )}
            {clearFailed && !restartRequested && (
              <p role="alert" className="delegation-inline-message">
                <span>会话保存失败</span>，未能清除原稿，请重试。
              </p>
            )}
            {saveError && (
              <p role="alert" className="delegation-inline-message">
                {saveError}
              </p>
            )}
            {message && !saveError && !saveFailed ? (
              <p className="delegation-inline-message" role="status">
                {message}
              </p>
            ) : null}
            {demoFinished ? (
              <div className="delegation-demo-result" role="status">
                <CheckCircle2 size={20} aria-hidden="true" />
                <div>
                  <strong>三个阶段已经完成演示验收</strong>
                  <p>
                    {jobPath && "约定已保存到本标签页的工作台。"}没有发送工作请求，也没有启动
                    Agent。
                  </p>
                </div>
              </div>
            ) : null}
          </div>
          <footer className="delegation-paper-footer">
            <div className="delegation-paper-actions">
              {revisingHistory ? (
                <>
                  <button
                    type="button"
                    className="delegation-quiet-action"
                    disabled={!!draft.pendingComment}
                    onClick={cancelHistoricalRevision}
                  >
                    放弃修改
                  </button>
                  <button
                    type="button"
                    className="delegation-accept"
                    disabled={!canRevise}
                    onClick={submitHistorical}
                  >
                    提交修改并重新验收
                  </button>
                </>
              ) : null}
              {!historicStage && !demoFinished && !candidate ? (
                <button
                  type="button"
                  className="delegation-quiet-action"
                  onClick={beginRevision}
                  disabled={!canRevise}
                >
                  <WandSparkles size={16} aria-hidden="true" />
                  {unresolved > 0 ? "根据批注修订" : "演示流式修订"}
                </button>
              ) : null}
              {candidate ? (
                <>
                  <button
                    type="button"
                    className="delegation-quiet-action"
                    onClick={discardRevision}
                  >
                    放弃修订
                  </button>
                  <button type="button" className="delegation-accept" onClick={adoptRevision}>
                    <Check size={15} aria-hidden="true" /> 采用这版
                  </button>
                </>
              ) : null}
              {jobPath ? (
                <button
                  type="button"
                  className="delegation-accept"
                  onClick={() => navigate(jobPath)}
                >
                  查看托管进度 <ArrowRight size={16} aria-hidden="true" />
                </button>
              ) : !revisingHistory && !candidate ? (
                <button
                  type="button"
                  className="delegation-accept"
                  onClick={accept}
                  disabled={
                    streaming ||
                    preparingRevision ||
                    candidate !== null ||
                    unresolved > 0 ||
                    historicStage ||
                    !canAccept ||
                    saveFailed ||
                    editingBody ||
                    demoFinished
                  }
                >
                  {stage === finalStageIndex ? "接受并交代（演示）" : "接受本阶段"}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </footer>
          {editingBody && !historical ? (
            <p className="delegation-accept-hint">请先完成正文编辑，再接受这一阶段。</p>
          ) : null}
        </article>

        {commentsOpen && <DelegationCommentPanel notes={notes} />}
      </div>
      <p className="delegation-bottom-note">
        <CornerUpLeft size={13} aria-hidden="true" />
        交互演示 · 仅在当前浏览器标签页保存，不会创建或运行真实任务。
      </p>
      <ModalShell
        open={sourceCommentId !== null}
        title="批注来源版本"
        width={640}
        footer={null}
        onClose={closeSource}
      >
        <div className="delegation-diff-source" aria-label="批注来源正文">
          <p>
            这条批注属于修订 r{sourceVersion ?? "—"}。只展示来源版本，不会把旧锚点猜测映射到新版。
          </p>
          {sourceComment ? <blockquote>{sourceComment.excerpt}</blockquote> : null}
          {sourceSnapshot ? (
            <Suspense
              fallback={
                <p className="delegation-loading" role="status">
                  正在载入来源正文…
                </p>
              }
            >
              <ReviewMarkdown>{sourceSnapshot.markdown}</ReviewMarkdown>
            </Suspense>
          ) : (
            <p>来源版本未保留完整正文，无法安全定位。</p>
          )}
        </div>
      </ModalShell>
      <ModalShell
        open={restartRequested}
        title="重新交代工作"
        width={440}
        footer={null}
        onClose={() => setRestartRequested(false)}
      >
        <ConfirmDialog
          title="放弃这份演示草稿？"
          description="重新开始将清空当前标签页中的正文、批注与阶段验收记录，无法撤销。"
          tone="warning"
          cancelText="继续审阅"
          confirmText="放弃并重新交代"
          onCancel={() => setRestartRequested(false)}
          onConfirm={restart}
        />
        {clearFailed && (
          <p role="alert">
            <span>会话保存失败</span>，未能清除原稿，请重试。
          </p>
        )}
      </ModalShell>
      <ModalShell
        open={pendingScenario !== null}
        title="切换体验情境"
        width={440}
        footer={null}
        onClose={() => setPendingScenario(null)}
      >
        <ConfirmDialog
          title="放弃当前草稿？"
          description="切换情境会清空本标签页中的正文、批注与阶段验收记录，无法撤销。"
          tone="warning"
          cancelText="继续审阅"
          confirmText="放弃并切换"
          onCancel={() => setPendingScenario(null)}
          onConfirm={() => {
            if (pendingScenario !== null) setScenario(pendingScenario);
          }}
        />
      </ModalShell>
    </section>
  );
}
