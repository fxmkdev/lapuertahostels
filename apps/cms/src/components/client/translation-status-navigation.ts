import type { FieldDestination } from "../../translation-status/types";

async function waitFor<T>(
  read: () => T | undefined | null,
  signal: AbortSignal,
): Promise<T> {
  const deadline = Date.now() + 3000;
  while (!signal.aborted && Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Translation field is unavailable");
}

function byId(scope: HTMLElement, id: string) {
  const element = scope.ownerDocument.getElementById(id);
  return element && scope.contains(element) ? element : undefined;
}

/** Operate only on the editing form; never fabricate validation errors to open fields. */
export async function navigateToTranslationField(
  form: HTMLElement,
  destination: FieldDestination,
  signal: AbortSignal,
) {
  let scope = form;
  for (const step of destination.steps) {
    if (step.kind === "tab") {
      const button = await waitFor(
        () =>
          Array.from(
            scope.querySelectorAll<HTMLButtonElement>(
              ".tabs-field__tab-button",
            ),
          ).find(
            (button) => button.firstChild?.textContent?.trim() === step.label,
          ),
        signal,
      );
      const tabs = button.closest<HTMLElement>(".tabs-field")!;
      button.click();
      scope = tabs.querySelector<HTMLElement>(
        ":scope > .tabs-field__content-wrap",
      )!;
    } else if (step.kind === "group") {
      scope = await waitFor(
        () => byId(scope, `field-${step.path.replaceAll(".", "__")}`),
        signal,
      );
    } else if (step.kind === "row") {
      scope = await waitFor(
        () =>
          byId(scope, `${step.path.replaceAll(".", "-")}-row-${step.index}`) ??
          byId(scope, `${step.path}-row-${step.index}`),
        signal,
      );
      const collapsible = scope.matches(".collapsible")
        ? scope
        : scope.querySelector<HTMLElement>(".collapsible");
      if (collapsible?.classList.contains("collapsible--collapsed")) {
        collapsible
          .querySelector<HTMLButtonElement>(".collapsible__toggle")
          ?.click();
      }
    } else {
      scope = await waitFor(
        () =>
          Array.from(
            scope.querySelectorAll<HTMLElement>(".collapsible-field"),
          ).find(
            (element) =>
              element
                .querySelector(".collapsible-field__row-label-wrap")
                ?.textContent?.trim() === step.label,
          ),
        signal,
      );
      scope
        .querySelector<HTMLButtonElement>(
          ".collapsible--collapsed .collapsible__toggle",
        )
        ?.click();
    }
    scope.scrollIntoView({ block: "center" });
  }
  const field = await waitFor(
    () =>
      byId(form, `field-${destination.path.replaceAll(".", "__")}`) ??
      Array.from(form.querySelectorAll<HTMLElement>("[data-field-path]")).find(
        (element) => element.dataset.fieldPath === destination.path,
      ),
    signal,
  );
  field.scrollIntoView({ block: "center" });
  const selector =
    'input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[contenteditable="true"],[tabindex="0"]';
  // Pathname fields remain locked until the editor explicitly unlocks them.
  // Focus their container so the unlock control is immediately reachable.
  if (field.matches("input[disabled],textarea[disabled]")) {
    const container =
      field.closest<HTMLElement>(".field-type") ?? field.parentElement!;
    container.tabIndex = -1;
    container.focus({ preventScroll: true });
    return;
  }
  const control = await waitFor(
    () =>
      field.matches(selector)
        ? field
        : (field.querySelector<HTMLElement>(selector) ??
          (field.querySelector("input[disabled]") ? field : undefined)),
    signal,
  );
  if (!control.matches(selector)) control.tabIndex = -1;
  control.focus({ preventScroll: true });
}
