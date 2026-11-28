import type { ReactNode } from "react";
import { useContext, useEffect, useRef } from "react";
import { PreviewNoticeContext } from "~/common/preview-notice";

export function PreviewFrame({
  toolbar,
  children,
  headerHeight,
  resetKey,
  scrollTargetId,
  scrollTargetKey,
}: {
  toolbar: ReactNode;
  children: ReactNode;
  headerHeight: number;
  resetKey?: string;
  scrollTargetId?: string;
  scrollTargetKey?: string;
}) {
  const notice = useContext(PreviewNoticeContext);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [resetKey]);
  useEffect(() => {
    if (!scrollTargetId) return;
    const frame = requestAnimationFrame(() => {
      const pane = content.current;
      const target = document.getElementById(scrollTargetId);
      if (!pane || !target || !pane.contains(target)) return;
      pane.scrollTo({
        top: Math.max(
          0,
          pane.scrollTop +
            target.getBoundingClientRect().top -
            pane.getBoundingClientRect().top -
            headerHeight -
            32,
        ),
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollTargetId, scrollTargetKey, headerHeight]);
  return (
    <div className="flex h-dvh min-w-0 flex-col overflow-hidden">
      <div
        data-preview-toolbar
        className="relative z-50 shrink-0 border-b border-neutral-300 bg-white p-3 text-sm text-neutral-900"
      >
        {toolbar}
      </div>
      {notice && <div className="shrink-0">{notice}</div>}
      {/* Keep absolute accessibility labels inside the scrolling pane. */}
      <div
        data-preview-content
        ref={content}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
        style={{ scrollPaddingTop: headerHeight + 32 }}
      >
        {children}
      </div>
    </div>
  );
}
