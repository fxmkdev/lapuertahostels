import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import type { Navbar } from "./navbar/navbar";
import { Header } from "./header";
import { banner, brand } from "~/common/cms-data.builders";

vi.mock("./navbar/navbar", () => ({
  Navbar: ({
    onHeightChanged,
    stickyTopOffset,
  }: ComponentProps<typeof Navbar>) => (
    <nav style={{ top: stickyTopOffset }}>
      <button onClick={() => onHeightChanged?.(80)}>
        Report navbar height
      </button>
    </nav>
  ),
}));
vi.mock("./banner", () => ({
  Banner: ({ message }: { message: string }) => <aside>{message}</aside>,
}));
vi.mock("./loading-bar", () => ({ LoadingBar: () => null }));

let observation: {
  element?: Element;
  callback: ResizeObserverCallback;
  disconnect: () => void;
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        observation = { callback, disconnect: vi.fn() };
      }
      observe(element: Element) {
        observation.element = element;
      }
      disconnect() {
        observation.disconnect();
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function resizeNotice(height: number) {
  const boxSize = [{ blockSize: height, inlineSize: 390 }];
  act(() =>
    observation.callback(
      [
        {
          target: observation.element!,
          borderBoxSize: boxSize,
          contentBoxSize: boxSize,
          devicePixelContentBoxSize: boxSize,
          contentRect: new DOMRect(0, 0, 390, height),
        },
      ],
      { observe() {}, unobserve() {}, disconnect() {} },
    ),
  );
}

function setup(notice?: ReactNode) {
  const testBrand = brand({ banner: banner("CMS promotion") });
  const onHeightChanged = vi.fn();
  const props = {
    brand: testBrand,
    allBrands: [testBrand],
    publishedLocales: [],
    onHeightChanged,
    notice,
  };
  const result = render(<Header {...props} />);
  return { ...result, props, onHeightChanged };
}

test("places the language banner above the promotion and navbar", () => {
  const { container } = setup(<aside>Language offer</aside>);
  const header = container.querySelector("header")!;
  const notice = screen.getByText("Language offer").parentElement!;
  expect(header.children[0]).toBe(notice);
  expect(header.children[1]).toBe(screen.getByText("CMS promotion"));
  expect(header.children[2]).toBe(screen.getByRole("navigation"));
  expect(notice).toHaveClass("sticky", "top-0");
});

test("reports combined heights and adjusts the navbar as the banner wraps or disappears", () => {
  const { onHeightChanged, rerender, props } = setup(
    <aside>Language offer</aside>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Report navbar height" }));
  expect(onHeightChanged).toHaveBeenLastCalledWith(80);
  for (const height of [52, 104]) {
    resizeNotice(height);
    expect(screen.getByRole("navigation")).toHaveStyle({ top: `${height}px` });
    expect(onHeightChanged).toHaveBeenLastCalledWith(80 + height);
  }
  rerender(<Header {...props} notice={undefined} />);
  resizeNotice(0);
  expect(screen.getByRole("navigation")).toHaveStyle({ top: "0px" });
  expect(onHeightChanged).toHaveBeenLastCalledWith(80);
});

test("adds no space when no language offer is present and disconnects its observer", () => {
  const { onHeightChanged, unmount } = setup();
  resizeNotice(0);
  fireEvent.click(screen.getByRole("button", { name: "Report navbar height" }));
  expect(screen.getByRole("navigation")).toHaveStyle({ top: "0px" });
  expect(onHeightChanged).toHaveBeenLastCalledWith(80);
  unmount();
  expect(observation.disconnect).toHaveBeenCalledOnce();
});
