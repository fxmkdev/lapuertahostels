import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PreviewFrame } from "./preview-frame";
import { PreviewNoticeContext } from "~/common/preview-notice";

afterEach(() => vi.restoreAllMocks());

test("keeps toolbar and scrollable content in separate rows and accounts for navigation height", () => {
  const subject = (height: number, scenario: string) => (
    <PreviewFrame
      toolbar={<label>Preview controls</label>}
      headerHeight={height}
      resetKey={scenario}
    >
      <main>Page content</main>
    </PreviewFrame>
  );
  const view = render(subject(80, "notFound"));
  const toolbar = screen.getByText("Preview controls").parentElement!;
  const content = screen.getByRole("main").parentElement!;
  expect(toolbar.parentElement).toBe(content.parentElement);
  expect(toolbar.nextElementSibling).toBe(content);
  expect(content).toHaveClass("overflow-y-auto");
  expect(content.style.scrollPaddingTop).toBe("112px");
  content.scrollTop = 500;
  view.rerender(subject(120, "serverError"));
  expect(content.scrollTop).toBe(0);
  expect(content.style.scrollPaddingTop).toBe("152px");
});

test("scrolls only its pane to the target, accounting for existing scroll and navigation height", () => {
  let pending: FrameRequestCallback;
  const request = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((callback) => {
      pending = callback;
      return 1;
    });
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  const outerScroll = vi.spyOn(window, "scrollTo");
  const subject = (height: number, key: string) => (
    <PreviewFrame
      toolbar="Controls"
      headerHeight={height}
      scrollTargetId="footer"
      scrollTargetKey={key}
    >
      <footer id="footer">Footer</footer>
    </PreviewFrame>
  );
  const view = render(subject(80, "puerta:en"));
  const footer = screen.getByRole("contentinfo");
  const pane = footer.parentElement!;
  pane.scrollTo = vi.fn();
  pane.scrollTop = 2000;
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 59, 872, 676),
  );
  vi.spyOn(footer, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 500, 872, 900),
  );
  act(() => pending(0));
  expect(pane.scrollTo).toHaveBeenLastCalledWith({ top: 2329 });

  view.rerender(subject(120, "puerta:en"));
  act(() => pending(0));
  expect(pane.scrollTo).toHaveBeenLastCalledWith({ top: 2289 });
  view.rerender(subject(120, "aqua:en"));
  act(() => pending(0));
  view.rerender(subject(120, "aqua:es"));
  act(() => pending(0));
  expect(request).toHaveBeenCalledTimes(4);
  expect(pane.scrollTo).toHaveBeenCalledTimes(4);
  expect(outerScroll).not.toHaveBeenCalled();
  view.unmount();
  expect(cancel).toHaveBeenCalledTimes(4);
});

test("ignores targets outside the pane and cancels pending scrolling on unmount", () => {
  let pending: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    pending = callback;
    return 42;
  });
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  const view = render(
    <>
      <footer id="outside">Outside</footer>
      <PreviewFrame
        toolbar="Controls"
        headerHeight={0}
        scrollTargetId="outside"
      >
        <main>Content</main>
      </PreviewFrame>
    </>,
  );
  const pane = screen.getByRole("main").parentElement!;
  pane.scrollTo = vi.fn();
  act(() => pending(0));
  expect(pane.scrollTo).not.toHaveBeenCalled();
  view.unmount();
  expect(cancel).toHaveBeenCalledWith(42);
  act(() => pending(0));
  expect(pane.scrollTo).not.toHaveBeenCalled();
});

test("keeps a connection notice between the toolbar and scrolling content", () => {
  render(
    <PreviewNoticeContext
      value={<div role="alert">Check your CMS session</div>}
    >
      <PreviewFrame toolbar="Preview controls" headerHeight={80}>
        <main>Retained content</main>
      </PreviewFrame>
    </PreviewNoticeContext>,
  );
  const toolbar = screen.getByText("Preview controls");
  const notice = screen.getByRole("alert").parentElement!;
  const pane = screen.getByRole("main").parentElement!;
  expect(toolbar.nextElementSibling).toBe(notice);
  expect(notice.nextElementSibling).toBe(pane);
  expect(notice.parentElement).toBe(toolbar.parentElement);
});
