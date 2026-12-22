import { afterEach, expect, it, vi } from "vitest";

import { navigateToTranslationField } from "./translation-status-navigation";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

it("opens the appropriate tab, row and group before focusing a nested field", async () => {
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  document.body.innerHTML =
    '<form><div class="tabs-field"><button type="button" class="tabs-field__tab-button">Content</button><div class="tabs-field__content-wrap"></div></div></form>';
  const form = document.querySelector("form")!;
  form.querySelector("button")!.addEventListener("click", () => {
    form.querySelector(".tabs-field__content-wrap")!.innerHTML =
      '<div id="content-row-0"><div class="collapsible collapsible--collapsed"><button type="button" class="collapsible__toggle">Open</button><div id="field-content__0__cta"><input id="field-content__0__cta__label" /></div></div></div>';
    const row = form.querySelector(".collapsible")!;
    row
      .querySelector("button")!
      .addEventListener("click", () =>
        row.classList.remove("collapsible--collapsed"),
      );
  });
  await navigateToTranslationField(
    form,
    {
      path: "content.0.cta.label",
      label: "Label",
      steps: [
        { kind: "tab", label: "Content" },
        { kind: "row", path: "content", index: 0 },
        { kind: "group", path: "content.0.cta" },
      ],
    },
    new AbortController().signal,
  );
  expect(document.activeElement?.id).toBe("field-content__0__cta__label");
  expect(form.querySelector(".collapsible--collapsed")).toBeNull();
  expect(scroll).toHaveBeenCalled();
});

it("never focuses a matching field outside the current document form", async () => {
  document.body.innerHTML = '<input id="field-title" /><form></form>';
  const controller = new AbortController();
  controller.abort();
  await expect(
    navigateToTranslationField(
      document.querySelector("form")!,
      { path: "title", label: "Title", steps: [] },
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(document.activeElement?.id).not.toBe("field-title");
});

it("leaves a locked pathname locked and focuses its container", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  document.body.innerHTML =
    '<form><div class="field-type"><button type="button">Unlock</button><input id="field-pathname" disabled /></div></form>';
  await navigateToTranslationField(
    document.querySelector("form")!,
    { path: "pathname", label: "Pathname", steps: [] },
    new AbortController().signal,
  );
  expect(document.activeElement?.className).toBe("field-type");
  expect((document.querySelector("input") as HTMLInputElement).disabled).toBe(
    true,
  );
});

it("finds Lexical fields by their data-field-path rather than an input ID", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  document.body.innerHTML =
    '<form><div data-field-path="content.0.text"><div contenteditable="true" tabindex="0"></div></div></form>';
  await navigateToTranslationField(
    document.querySelector("form")!,
    { path: "content.0.text", label: "Text", steps: [] },
    new AbortController().signal,
  );
  expect(document.activeElement?.getAttribute("contenteditable")).toBe("true");
});
