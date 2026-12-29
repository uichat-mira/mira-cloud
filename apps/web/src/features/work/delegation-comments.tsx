import { Check, CheckCircle2, MessageSquare, Plus, X } from "lucide-react";
import type { ReviewComment } from "./delegation-document";
import type { ReviewNotes } from "./delegation-notes";

const statusLabels: Record<ReviewComment["status"], string> = {
  open: "待处理",
  suggested: "已建议处理（演示）",
  resolved: "已解决",
  abandoned: "已放弃",
};

export function SelectionAction({ notes }: { notes: ReviewNotes }) {
  const { showSelection, openComments, selectionPosition, keepSelection } = notes;
  if (!showSelection) return null;
  return (
    <button
      type="button"
      className={
        selectionPosition
          ? "delegation-selected-comment is-floating"
          : "delegation-selected-comment"
      }
      style={
        selectionPosition ? { left: selectionPosition.left, top: selectionPosition.top } : undefined
      }
      onPointerDown={(event) => {
        keepSelection();
        if (event.pointerType === "mouse") event.preventDefault();
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={openComments}
    >
      <MessageSquare size={14} aria-hidden="true" /> 批注所选文字
    </button>
  );
}

export function DelegationCommentPanel({ notes }: { notes: ReviewNotes }) {
  const {
    closeComments,
    activeCommentId,
    currentComments,
    unresolved,
    abandonedCount,
    suggestedCount,
    selectedSuggestedCommentIds,
    confirmSelectedComments,
    toggleSuggestedCommentSelection,
    updateComment,
    loadDemoComments,
    revision,
    locked,
    candidate,
    jumpToCommentSource,
    pendingAnchor,
    wholeStageComment,
    compose,
    commentText,
    pending,
    addComment,
    targetStage,
    discardComment,
  } = notes;
  return (
    <div className="delegation-comment-overlay">
      <button
        type="button"
        className="delegation-comment-backdrop"
        aria-label="关闭批注"
        onClick={() => closeComments()}
      />
      <aside id="delegation-comments-panel" className="delegation-comments" aria-label="随文批注">
        <div className="delegation-comments-header">
          <div>
            <small>Review notes</small>
            <h3>
              随文批注 <span>{currentComments.length}</span>
            </h3>
          </div>
          <button type="button" aria-label="收起批注" onClick={() => closeComments()}>
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        <p className="delegation-comment-caption">
          {unresolved > 0 ? "待处理 " + unresolved + " 条，请逐条核对。" : "没有待处理批注。"}{" "}
          已解决 {currentComments.filter((c) => c.status === "resolved").length}，已放弃{" "}
          {abandonedCount}。
        </p>
        {suggestedCount > 0 && !locked ? (
          <div className="delegation-comment-batch">
            <span>只确认已勾选且已有处理建议的批注</span>
            <button
              type="button"
              disabled={selectedSuggestedCommentIds.length === 0}
              onClick={confirmSelectedComments}
            >
              <CheckCircle2 size={13} aria-hidden="true" />
              确认选中（{selectedSuggestedCommentIds.length}）
            </button>
          </div>
        ) : null}
        <div className="delegation-comment-list" role="region" aria-label="批注列表" tabIndex={0}>
          {currentComments.length ? (
            currentComments.map((comment) => {
              const reason =
                candidate?.commentResponses.find((response) => response.commentId === comment.id)
                  ?.reason ?? comment.suggestedReason;
              return (
                <article
                  key={comment.id}
                  id={"delegation-comment-" + comment.id}
                  className="delegation-comment-item"
                  data-selected={activeCommentId === comment.id}
                >
                  <span className="delegation-comment-status">{statusLabels[comment.status]}</span>
                  {comment.anchor &&
                  (comment.anchor.status === "active" ||
                    comment.anchor.version.revision !== revision) ? (
                    <button
                      type="button"
                      className="delegation-comment-source"
                      onClick={() => jumpToCommentSource(comment.id)}
                    >
                      <blockquote>{comment.excerpt}</blockquote>
                      <span>
                        {candidate || comment.anchor.version.revision !== revision
                          ? "查看来源版本 r" + comment.anchor.version.revision
                          : "返回原文"}
                      </span>
                    </button>
                  ) : (
                    <blockquote>
                      {comment.excerpt}
                      {comment.anchor?.status === "lost" ? (
                        <small> · 定位失效，原版本保留</small>
                      ) : null}
                    </blockquote>
                  )}
                  <p>{comment.text}</p>
                  {reason ? (
                    <p className="delegation-comment-proposal">
                      <span>处理建议：</span>
                      {reason}
                    </p>
                  ) : null}
                  {comment.status === "suggested" && !locked ? (
                    <>
                      <label className="delegation-comment-select">
                        <input
                          type="checkbox"
                          aria-label={`选择批注 ${comment.id} 进行批量确认`}
                          checked={selectedSuggestedCommentIds.includes(comment.id)}
                          onChange={(event) =>
                            toggleSuggestedCommentSelection(comment.id, event.currentTarget.checked)
                          }
                        />
                        <span>纳入批量确认</span>
                      </label>
                      <div className="delegation-comment-actions">
                        <button type="button" onClick={() => updateComment(comment.id, "resolved")}>
                          <Check size={13} aria-hidden="true" /> 确认解决
                        </button>
                        <button
                          type="button"
                          onClick={() => updateComment(comment.id, "abandoned")}
                        >
                          放弃
                        </button>
                      </div>
                    </>
                  ) : comment.status === "open" && !locked ? (
                    <button
                      type="button"
                      className="delegation-comment-abandon"
                      onClick={() => updateComment(comment.id, "abandoned")}
                    >
                      放弃此批注
                    </button>
                  ) : null}
                </article>
              );
            })
          ) : (
            <div className="delegation-comment-empty">
              <p>当前没有需要查看的批注。请先框选正文；也可以明确选择批注整个阶段。</p>
              {!locked ? (
                <button
                  type="button"
                  className="delegation-comment-demo"
                  onClick={loadDemoComments}
                >
                  载入三条演示批注
                </button>
              ) : null}
            </div>
          )}
        </div>
        {!locked ? (
          pendingAnchor || wholeStageComment ? (
            <div className="delegation-comment-compose">
              <label htmlFor="delegation-comment-input">
                {pendingAnchor ? "批注所选文字" : "批注整个阶段"}
              </label>
              {pendingAnchor ? <blockquote>{pendingAnchor.excerpt}</blockquote> : null}
              <button
                type="button"
                className="delegation-comment-clear-selection"
                onClick={pendingAnchor ? targetStage : discardComment}
              >
                {pendingAnchor ? "改为批注整个阶段" : pending ? "放弃批注草稿" : "取消全文批注"}
              </button>
              <textarea
                id="delegation-comment-input"
                value={commentText}
                onChange={(event) => compose(event.target.value)}
                placeholder="例如：只关注有用户或商业证据的变化…"
                rows={3}
              />
              {pending && <p>尚未添加。请先添加或放弃这条批注，再修订或验收。</p>}
              {pending?.anchor && (
                <button
                  type="button"
                  className="delegation-comment-clear-selection"
                  onClick={discardComment}
                >
                  放弃批注草稿
                </button>
              )}
              <button type="button" disabled={!commentText.trim()} onClick={addComment}>
                <Plus size={14} aria-hidden="true" /> 添加批注
              </button>
            </div>
          ) : (
            <div className="delegation-comment-compose delegation-comment-compose-empty">
              <p>先选中正文中的文字，才能添加随文批注。</p>
              <button
                type="button"
                className="delegation-comment-stage-target"
                onClick={targetStage}
              >
                批注整个阶段
              </button>
            </div>
          )
        ) : null}
      </aside>
    </div>
  );
}
