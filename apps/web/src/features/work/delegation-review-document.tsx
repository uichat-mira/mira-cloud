import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { codeMirror } from "@milkdown/crepe/feature/code-mirror";
import { imageBlock } from "@milkdown/crepe/feature/image-block";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { placeholder } from "@milkdown/crepe/feature/placeholder";
import { table } from "@milkdown/crepe/feature/table";
import { editorViewCtx } from "@milkdown/kit/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import {
  createReviewAnchorPlugin,
  reviewAnchorKey,
  type ReviewVersion,
  type TextReviewAnchor,
} from "./delegation-review-poc";

export type ReviewDocumentHandle = { flush: () => boolean };

type DelegationReviewDocumentProps = {
  editorRef?: Ref<ReviewDocumentHandle>;
  markdown: string;
  editable: boolean;
  anchors: readonly TextReviewAnchor[];
  version: ReviewVersion;
  onChange: (markdown: string) => boolean;
  onSelection: (anchor: TextReviewAnchor) => void;
  onSelectionCleared: () => void;
  onAnchorsChange: (anchors: TextReviewAnchor[]) => void;
  onOpenAnchor: (id: string) => void;
  onReady: (view: EditorView | null) => void;
};

// An annotation affordance should follow a settled selection, not a dragging finger.
const SELECTION_SETTLE_MS = 180;

function sameAnchors(a: readonly TextReviewAnchor[], b: readonly TextReviewAnchor[]) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function ReviewEditor({
  editorRef,
  markdown,
  editable,
  anchors,
  version,
  onChange,
  onSelection,
  onSelectionCleared,
  onAnchorsChange,
  onOpenAnchor,
  onReady,
}: DelegationReviewDocumentProps) {
  const crepeRef = useRef<CrepeBuilder | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const syncedDoc = useRef<EditorView["state"]["doc"] | null>(null);
  const selectingRef = useRef(false);
  const selectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialMarkdownRef = useRef(markdown);
  const initialAnchorsRef = useRef(anchors);
  const callbacksRef = useRef({
    onChange,
    onSelection,
    onSelectionCleared,
    onAnchorsChange,
    onOpenAnchor,
    onReady,
  });
  const versionRef = useRef(version);
  const editableRef = useRef(editable);
  callbacksRef.current = {
    onChange,
    onSelection,
    onSelectionCleared,
    onAnchorsChange,
    onOpenAnchor,
    onReady,
  };
  versionRef.current = version;
  editableRef.current = editable;

  // Milkdown debounces updates. Done must drain the same document and anchor
  // snapshot before React swaps the editable view for the read-only one.
  const flush = useCallback(() => {
    const view = viewRef.current;
    const crepe = crepeRef.current;
    if (!view || !crepe || view.isDestroyed || !editableRef.current || view.composing) return false;
    const { state } = view;
    if (state.doc === syncedDoc.current) return true;
    if (!callbacksRef.current.onChange(crepe.getMarkdown())) return false;
    callbacksRef.current.onAnchorsChange(reviewAnchorKey.getState(state)?.anchors ?? []);
    syncedDoc.current = state.doc;
    return true;
  }, []);
  useImperativeHandle(editorRef, () => ({ flush }), [flush]);

  // A readonly ProseMirror selection can lag behind the native browser selection.
  // Use only a live DOM selection to offer a *new* annotation; never resurrect a
  // stale editor range after the browser selection has collapsed.
  const captureSelection = useCallback(() => {
    if (editableRef.current || !viewRef.current) return;
    const view = viewRef.current;
    const selection = window.getSelection();
    if (
      !selection ||
      selection.isCollapsed ||
      !selection.anchorNode ||
      !selection.focusNode ||
      !view.dom.contains(selection.anchorNode) ||
      !view.dom.contains(selection.focusNode)
    ) {
      callbacksRef.current.onSelectionCleared();
      return;
    }
    try {
      const a = view.posAtDOM(selection.anchorNode, selection.anchorOffset);
      const b = view.posAtDOM(selection.focusNode, selection.focusOffset);
      const from = Math.min(a, b);
      const to = Math.max(a, b);
      const excerpt = from < to ? view.state.doc.textBetween(from, to, " ") : "";
      if (excerpt.trim().length < 2 || to > view.state.doc.content.size) {
        callbacksRef.current.onSelectionCleared();
        return;
      }
      callbacksRef.current.onSelection({
        id: "pending",
        version: versionRef.current,
        from,
        to,
        excerpt,
        status: "active",
      });
    } catch {
      callbacksRef.current.onSelectionCleared();
    }
  }, []);

  const cancelSelectionTimer = useCallback(() => {
    if (selectionTimerRef.current !== null) {
      clearTimeout(selectionTimerRef.current);
      selectionTimerRef.current = null;
    }
  }, []);

  const queueSelection = useCallback(() => {
    cancelSelectionTimer();
    if (editableRef.current) return;
    const selection = window.getSelection();
    const view = viewRef.current;
    if (
      selectingRef.current ||
      !selection ||
      selection.isCollapsed ||
      !view ||
      !selection.anchorNode ||
      !selection.focusNode ||
      !view.dom.contains(selection.anchorNode) ||
      !view.dom.contains(selection.focusNode)
    ) {
      callbacksRef.current.onSelectionCleared();
      return;
    }

    // Reset on every selectionchange: a range isn't actionable until it stops
    // moving. Invalid/collapsed selections still clear immediately.
    callbacksRef.current.onSelectionCleared();
    selectionTimerRef.current = setTimeout(() => {
      selectionTimerRef.current = null;
      if (!selectingRef.current) captureSelection();
    }, SELECTION_SETTLE_MS);
  }, [cancelSelectionTimer, captureSelection]);

  useEffect(() => {
    const handlePointerEnd = () => {
      if (!selectingRef.current) return;
      selectingRef.current = false;
      queueSelection();
    };
    const handlePointerCancel = () => {
      selectingRef.current = false;
      cancelSelectionTimer();
      callbacksRef.current.onSelectionCleared();
    };
    const handleOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(".delegation-review-editor") ||
        target.closest(".delegation-selected-comment")
      )
        return;
      selectingRef.current = false;
      cancelSelectionTimer();
      callbacksRef.current.onSelectionCleared();
    };
    document.addEventListener("selectionchange", queueSelection);
    document.addEventListener("pointerup", handlePointerEnd);
    document.addEventListener("pointercancel", handlePointerCancel);
    document.addEventListener("pointerdown", handleOutsidePointer, true);
    return () => {
      cancelSelectionTimer();
      document.removeEventListener("selectionchange", queueSelection);
      document.removeEventListener("pointerup", handlePointerEnd);
      document.removeEventListener("pointercancel", handlePointerCancel);
      document.removeEventListener("pointerdown", handleOutsidePointer, true);
    };
  }, [cancelSelectionTimer, queueSelection]);

  useEffect(() => {
    crepeRef.current?.setReadonly(!editable);
  }, [editable]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = reviewAnchorKey.getState(view.state)?.anchors ?? [];
    if (!sameAnchors(current, anchors)) {
      view.dispatch(
        view.state.tr.setMeta(reviewAnchorKey, { kind: "replace", anchors: [...anchors] }),
      );
    }
  }, [anchors]);

  useEffect(
    () => () => {
      viewRef.current = null;
      callbacksRef.current.onReady(null);
    },
    [],
  );

  useEditor((root) => {
    // Import only the active review features. The full preset bundles KaTeX
    // even with LaTeX disabled. Keep its code-block theme and language list.
    const crepe = new CrepeBuilder({
      root,
      defaultValue: initialMarkdownRef.current,
    })
      .addFeature(listItem)
      .addFeature(imageBlock)
      .addFeature(placeholder)
      .addFeature(codeMirror, { languages, theme: oneDark })
      .addFeature(table);
    crepeRef.current = crepe;
    crepe.setReadonly(!editableRef.current);
    crepe.editor.use($prose(() => createReviewAnchorPlugin(initialAnchorsRef.current)));
    crepe.on((listener) => {
      listener.mounted((ctx) => {
        const view = ctx.get(editorViewCtx);
        viewRef.current = view;
        syncedDoc.current = view.state.doc;
        callbacksRef.current.onReady(view);
        const loaded = reviewAnchorKey.getState(view.state)?.anchors ?? [];
        if (!sameAnchors(loaded, initialAnchorsRef.current))
          callbacksRef.current.onAnchorsChange(loaded);
      });
      listener.updated(() => {
        flush();
      });
      listener.selectionUpdated(() => {
        // Preserves the selected range even if a subsequent toolbar click moves focus.
        queueSelection();
      });
    });
    return crepe;
  }, []);

  return (
    <div
      className={editable ? "delegation-review-editor is-editing" : "delegation-review-editor"}
      onPointerDownCapture={() => {
        if (editableRef.current) return;
        selectingRef.current = true;
        cancelSelectionTimer();
        callbacksRef.current.onSelectionCleared();
      }}
      onMouseUp={queueSelection}
      onTouchEnd={() => window.requestAnimationFrame(queueSelection)}
      onKeyUp={queueSelection}
      onClickCapture={(event) => {
        if (editableRef.current) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        const id = target.closest("[data-anchor-id]")?.getAttribute("data-anchor-id");
        if (id) callbacksRef.current.onOpenAnchor(id);
      }}
      onKeyDownCapture={(event) => {
        if (editableRef.current || !["Enter", " "].includes(event.key)) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        const id = target.closest("[data-anchor-id]")?.getAttribute("data-anchor-id");
        if (!id) return;
        event.preventDefault();
        callbacksRef.current.onOpenAnchor(id);
      }}
    >
      <Milkdown />
    </div>
  );
}

export default function DelegationReviewDocument(props: DelegationReviewDocumentProps) {
  return (
    <MilkdownProvider>
      <ReviewEditor {...props} />
    </MilkdownProvider>
  );
}
