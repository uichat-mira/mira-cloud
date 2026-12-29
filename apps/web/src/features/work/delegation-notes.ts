import { useState, useMemo, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { TextReviewAnchor } from "./delegation-review-poc";
import type { RevisionCandidate } from "./delegation-revision-poc";
import type { DelegationStage } from "./delegation-fixtures";
import {
  resolveSelectedSuggestedComments,
  updateReviewComments,
  type DelegationDraft,
  type DocumentSnapshot,
} from "./delegation-document";

type Props = {
  draft: DelegationDraft;
  stage: DelegationStage;
  candidate: RevisionCandidate | null;
  editingBody: boolean;
  startWithComment: boolean;
  locked: boolean;
  setDraft: Dispatch<SetStateAction<DelegationDraft>>;
  setMessage: (value: string) => void;
};

export function useReviewNotes({
  draft,
  stage,
  candidate,
  editingBody,
  startWithComment,
  locked,
  setDraft,
  setMessage,
}: Props) {
  const comments = draft.comments;
  const record = draft.stages[stage];
  const [commentsOpen, setCommentsOpen] = useState(startWithComment);
  const [selectionAnchor, setPendingAnchor] = useState<TextReviewAnchor | null>(null);
  const [stageTarget, setWholeStageComment] = useState(startWithComment);
  const pendingStage = draft.pendingComment?.stage;
  const pending = pendingStage === stage ? draft.pendingComment : undefined;
  const commentText = pending?.text ?? "";
  const pendingAnchor = pending ? pending.anchor : selectionAnchor;
  const wholeStageComment = pending ? !pending.anchor : stageTarget;
  const compose = (text: string, anchor = pendingAnchor) => {
    setDraft((previous) => ({
      ...previous,
      pendingComment: text ? { stage, text, anchor } : undefined,
    }));
    setPendingAnchor(anchor);
    setWholeStageComment(!anchor);
  };
  const [selectionPosition, setSelectionPosition] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [activeCommentId, setActiveCommentId] = useState<number | null>(null);
  const [selectedCommentIds, setSelectedCommentIds] = useState<number[]>([]);
  const documentViewRef = useRef<EditorView | null>(null);
  const sheetScrollRef = useRef(0);
  const commentIntentRef = useRef(false);
  const [sourceCommentId, setSourceCommentId] = useState<number | null>(null);
  useEffect(() => {
    setSelectedCommentIds([]);
  }, [draft.scenarioId, stage]);
  // Abandoning closes a review item. Retain its status in the session draft
  // for version provenance, but never show it as active work or a text mark.
  const currentComments = comments.filter(
    (comment) => comment.stage === stage && comment.status !== "abandoned",
  );
  const suggestedComments = currentComments.filter((comment) => comment.status === "suggested");
  const selectedSuggestedCommentIds = suggestedComments
    .filter((comment) => selectedCommentIds.includes(comment.id))
    .map((comment) => comment.id);
  const documentAnchors = useMemo(
    () =>
      comments.flatMap((comment): TextReviewAnchor[] =>
        comment.stage === stage &&
        comment.status !== "abandoned" &&
        comment.anchor &&
        comment.anchor.version.revision === record.revision
          ? [
              {
                id: String(comment.id),
                version: comment.anchor.version,
                from: comment.anchor.from,
                to: comment.anchor.to,
                excerpt: comment.excerpt,
                status: comment.anchor.status,
              },
            ]
          : [],
      ),
    [comments, stage, record.revision],
  );
  const unresolved = currentComments.filter(
    (comment) => comment.status === "open" || comment.status === "suggested",
  ).length;
  const sourceComment = currentComments.find((item) => item.id === sourceCommentId);
  const sourceVersion = sourceComment?.anchor?.version.revision;
  const sourceSnapshot: DocumentSnapshot | null =
    sourceVersion === undefined
      ? null
      : sourceVersion === record.revision
        ? record
        : ((candidate?.baseline.revision === sourceVersion
            ? candidate.baseline
            : record.reviewHistory?.find((item) => item.revision === sourceVersion)) ?? null);
  const openComments = () => {
    if (!commentsOpen) sheetScrollRef.current = window.scrollY;
    setCommentsOpen(true);
  };

  const closeComments = (restoreReadingPosition = true) => {
    setCommentsOpen(false);
    resetSelection();
    if (restoreReadingPosition && window.matchMedia?.("(max-width: 700px)").matches) {
      window.requestAnimationFrame(() => window.scrollTo(0, sheetScrollRef.current));
    }
  };

  useEffect(() => {
    if (!commentsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeComments();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commentsOpen]);

  const addComment = () => {
    const text = commentText.trim();
    // Opening the review list alone never authorizes a new comment. Even a
    // programmatic submit needs either a proven text anchor or explicit
    // whole-stage intent, not an implicit fallthrough to "本阶段整体".
    if (!text || (!pendingAnchor && !wholeStageComment) || locked) return;
    const view = documentViewRef.current;
    if (
      pendingAnchor &&
      (!view ||
        pendingAnchor.status !== "active" ||
        pendingAnchor.version.stage !== stage ||
        pendingAnchor.version.revision !== record.revision ||
        pendingAnchor.from >= pendingAnchor.to ||
        pendingAnchor.to > view.state.doc.content.size ||
        view.state.doc.textBetween(pendingAnchor.from, pendingAnchor.to, " ") !==
          pendingAnchor.excerpt)
    ) {
      setMessage("原文已变动。可以改为批注整个阶段，或放弃草稿后重新选择原文。");
      setPendingAnchor(null);
      return;
    }
    setDraft((previous) =>
      updateReviewComments({ ...previous, pendingComment: undefined }, (items) => {
        const id = Math.max(0, ...items.map((item) => item.id)) + 1;
        return [
          ...items,
          {
            id,
            stage,
            excerpt: pendingAnchor ? pendingAnchor.excerpt : "本阶段整体",
            ...(pendingAnchor
              ? {
                  anchor: {
                    from: pendingAnchor.from,
                    to: pendingAnchor.to,
                    version: pendingAnchor.version,
                    status: "active" as const,
                  },
                }
              : {}),
            text,
            status: "open" as const,
          },
        ];
      }),
    );
    resetSelection();
    openComments();
    setMessage("批注已加入本次演示草稿。还没有提交给真实 Agent。");
  };

  const loadDemoComments = () => {
    if (locked || editingBody || currentComments.length > 0) return;
    const examples = [
      "请先说明如何核实资料来源。",
      "研究重点需要更具体。",
      "保留尚未确认的范围和风险。",
    ];
    setDraft((previous) =>
      updateReviewComments(previous, (items) => {
        const firstId = Math.max(0, ...items.map((item) => item.id)) + 1;
        return [
          ...items,
          ...examples.map((text, offset) => ({
            id: firstId + offset,
            stage,
            excerpt: "本阶段整体",
            text,
            status: "open" as const,
          })),
        ];
      }),
    );
    setMessage("已加入三条演示批注，供集中修订体验；并未提交给 AI。");
  };

  const updateAnchors = (nextAnchors: TextReviewAnchor[]) => {
    setDraft((previous) => {
      let changed = false;
      const byId = new Map(nextAnchors.map((anchor) => [anchor.id, anchor]));
      const updated = previous.comments.map((comment) => {
        if (comment.stage !== stage || !comment.anchor) return comment;
        const next = byId.get(String(comment.id));
        if (
          !next ||
          (next.from === comment.anchor.from &&
            next.to === comment.anchor.to &&
            next.status === comment.anchor.status)
        )
          return comment;
        changed = true;
        return {
          ...comment,
          anchor: {
            ...comment.anchor,
            from: next.from,
            to: next.to,
            status: next.status,
          },
        };
      });
      return changed ? { ...previous, comments: updated } : previous;
    });
  };

  const openAnchoredComment = (id: string) => {
    const index = Number(id);
    if (!Number.isSafeInteger(index)) return;
    setActiveCommentId(index);
    openComments();
    window.requestAnimationFrame(() =>
      document.getElementById("delegation-comment-" + id)?.scrollIntoView({ block: "nearest" }),
    );
  };

  const jumpToCommentSource = (commentId: number) => {
    const entry = currentComments.find((item) => item.id === commentId);
    const anchor = entry?.anchor;
    if (!anchor) return;
    // Old anchors always belong to the source revision, not matching text in
    // the new document. Never attempt implicit cross-version relocation.
    if (candidate || anchor.version.revision !== record.revision) {
      if (
        !record.reviewHistory?.some((item) => item.revision === anchor.version.revision) &&
        candidate?.baseline.revision !== anchor.version.revision
      ) {
        setMessage("批注来源版本未保存，不能猜测在新版中的位置。");
        return;
      }
      setSourceCommentId(commentId);
      return;
    }
    const view = documentViewRef.current;
    if (anchor.status !== "active" || !view) return;
    if (
      anchor.to > view.state.doc.content.size ||
      view.state.doc.textBetween(anchor.from, anchor.to, " ") !== entry.excerpt
    ) {
      setMessage("原文定位已失效，无法安全跳转。");
      return;
    }
    setActiveCommentId(commentId);
    closeComments(false);
    window.requestAnimationFrame(() => {
      view.focus();
      view.dispatch(
        view.state.tr
          .setSelection(TextSelection.create(view.state.doc, anchor.from, anchor.to))
          .scrollIntoView(),
      );
      // The read-only editor may not paint its internal selection into the native
      // browser Selection. Resolve it via ProseMirror DOM coordinates, not text search.
      const start = view.domAtPos(anchor.from);
      const end = view.domAtPos(anchor.to);
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      view.dom
        .querySelector('[data-anchor-id="' + commentId + '"]')
        ?.scrollIntoView({ block: "center" });
    });
  };

  const updateComment = (id: number, status: "resolved" | "abandoned") => {
    if (locked) return;
    setDraft((previous) =>
      updateReviewComments(previous, (items) =>
        items.map((comment) => (comment.id === id ? { ...comment, status } : comment)),
      ),
    );
    setSelectedCommentIds((previous) => previous.filter((selectedId) => selectedId !== id));
  };

  const toggleSuggestedCommentSelection = (id: number, checked: boolean) => {
    if (locked) return;
    if (!suggestedComments.some((comment) => comment.id === id)) return;
    setSelectedCommentIds((previous) =>
      checked
        ? previous.includes(id)
          ? previous
          : [...previous, id]
        : previous.filter((selectedId) => selectedId !== id),
    );
  };

  const confirmSelectedComments = () => {
    if (locked) return;
    const selectedIds = selectedSuggestedCommentIds;
    if (selectedIds.length === 0) return;
    setDraft((previous) => resolveSelectedSuggestedComments(previous, stage, selectedIds));
    setSelectedCommentIds((previous) =>
      previous.filter((selectedId) => !selectedIds.includes(selectedId)),
    );
  };

  const clearDocumentSelection = () => {
    // Once the user explicitly opens the composer, preserve the chosen excerpt
    // until they submit or dismiss it; focusing the textarea collapses Selection.
    if (commentsOpen || commentIntentRef.current) return;
    setPendingAnchor(null);
    setSelectionPosition(null);
  };

  const selectDocumentText = (anchor: TextReviewAnchor) => {
    // A visible review rail must continue accepting new source selections.
    // The sidebar composer uses the latest stable range; the floating entry
    // is only needed while the review rail is closed.
    if (locked || editingBody || pending) return;
    if (anchor.excerpt.length > 600) {
      setMessage("选区过长，请选择不超过 600 字的段落。");
      return;
    }
    setPendingAnchor(anchor);
    setWholeStageComment(false);
    const view = documentViewRef.current;
    const container = view?.dom.closest(".delegation-document-text");
    if (view && container) {
      try {
        const pos = view.coordsAtPos(anchor.to);
        const box = container.getBoundingClientRect();
        setSelectionPosition({
          left: Math.max(0, Math.min(box.width - 155, pos.left - box.left)),
          top: Math.max(0, Math.min(box.height - 12, pos.bottom - box.top + 8)),
        });
      } catch {
        // Browser-less unit runners have no text geometry; the entry stays in flow.
        setSelectionPosition(null);
      }
    }
  };

  function resetSelection() {
    setPendingAnchor(null);
    setWholeStageComment(false);
    setSelectionPosition(null);
    commentIntentRef.current = false;
  }
  function resetPanel() {
    resetSelection();
    setSourceCommentId(null);
    setCommentsOpen(false);
    setActiveCommentId(null);
  }
  function targetStage() {
    if (pending) compose(commentText, null);
    setPendingAnchor(null);
    setSelectionPosition(null);
    setWholeStageComment(true);
  }
  function discardComment() {
    if (pending) compose("");
    resetSelection();
  }
  const editor = {
    anchors: candidate ? [] : documentAnchors,
    onReady: (view: EditorView | null) => {
      documentViewRef.current = candidate ? null : view;
    },
    onSelection: selectDocumentText,
    onSelectionCleared: clearDocumentSelection,
    onAnchorsChange: (anchors: TextReviewAnchor[]) => {
      if (!locked) updateAnchors(anchors);
    },
    onOpenAnchor: (id: string) => {
      if (!candidate) openAnchoredComment(id);
    },
  };
  return {
    commentsOpen,
    openComments,
    closeComments,
    editor,
    resetPanel,
    resetSelection,
    pending,
    pendingStage,
    sourceCommentId,
    sourceVersion,
    sourceSnapshot,
    sourceComment,
    closeSource: () => setSourceCommentId(null),
    showSelection: !!pendingAnchor && !pending && !commentsOpen && !editingBody && !locked,
    keepSelection: () => {
      commentIntentRef.current = true;
    },
    selectionPosition,
    activeCommentId,
    currentComments,
    unresolved,
    abandonedCount: comments.filter((c) => c.stage === stage && c.status === "abandoned").length,
    suggestedCount: suggestedComments.length,
    selectedSuggestedCommentIds,
    confirmSelectedComments,
    toggleSuggestedCommentSelection,
    updateComment,
    loadDemoComments,
    revision: record.revision,
    locked,
    candidate,
    jumpToCommentSource,
    pendingAnchor,
    wholeStageComment,
    compose,
    commentText,
    addComment,
    targetStage,
    discardComment,
  };
}
export type ReviewNotes = ReturnType<typeof useReviewNotes>;
