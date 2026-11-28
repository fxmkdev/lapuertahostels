import type { Field, PayloadRequest } from "payload";

import { getLabelText } from "../common/labels";
import type {
  FieldDestination,
  NavigationStep,
  TranslationStatus,
} from "./types";

type Data = Record<string, unknown>;
type Candidate = FieldDestination & {
  identity: string;
  required: boolean;
  populated: boolean;
};
type Context = {
  path: string;
  identity: string;
  breadcrumbs: string[];
  steps: NavigationStep[];
  blockData?: Data;
};

export function isRecord(value: unknown): value is Data {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasContent(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (!isRecord(value)) return false;
  // Lexical's empty root/paragraph nodes are objects too. Only actual text
  // counts as content with this CMS's text-only editor features.
  if (typeof value.text === "string" && value.text.trim()) return true;
  if (isRecord(value.root)) return hasContent(value.root);
  return Array.isArray(value.children) && value.children.some(hasContent);
}

function join(parent: string, name: string) {
  return parent ? `${parent}.${name}` : name;
}

/** Flatten locale maps without following relationships or applying fallbacks. */
export function projectLocale(
  fields: Field[],
  data: Data,
  locale: string,
): Data {
  const result = { ...data };
  for (const field of fields) {
    if (field.type === "tabs") {
      for (const tab of field.tabs) {
        if ("name" in tab && tab.name) {
          const value = data[tab.name];
          result[tab.name] = projectLocale(
            tab.fields,
            isRecord(value) ? value : {},
            locale,
          );
        } else Object.assign(result, projectLocale(tab.fields, result, locale));
      }
    } else if (!("name" in field) || !field.name) {
      if ("fields" in field)
        Object.assign(result, projectLocale(field.fields, result, locale));
    } else {
      let value = data[field.name];
      if ("localized" in field && field.localized)
        value = isRecord(value) ? value[locale] : undefined;
      if (field.type === "group")
        value = projectLocale(
          field.fields,
          isRecord(value) ? value : {},
          locale,
        );
      if (
        (field.type === "array" || field.type === "blocks") &&
        Array.isArray(value)
      ) {
        value = value.map((row: unknown) => {
          if (!isRecord(row)) return row;
          const nested =
            field.type === "array"
              ? field.fields
              : field.blocks.find(
                  (block) =>
                    typeof block !== "string" && block.slug === row.blockType,
                )?.fields;
          return nested ? projectLocale(nested, row, locale) : row;
        });
      }
      result[field.name] = value;
    }
  }
  return result;
}

export function analyzeTranslations({
  fields,
  savedData,
  currentData,
  currentLocale,
  locales,
  req,
}: {
  fields: Field[];
  savedData?: Data;
  currentData: Data;
  currentLocale: string;
  locales: { code: string; label: string }[];
  req: PayloadRequest;
}): TranslationStatus {
  const candidates = new Map<string, Candidate[]>();
  const label = (value: unknown, fallback: string): string => {
    if (
      typeof value === "string" ||
      typeof value === "function" ||
      isRecord(value)
    ) {
      return (
        getLabelText(value as Parameters<typeof getLabelText>[0], req.i18n) ||
        fallback
      );
    }
    return fallback;
  };
  for (const locale of locales) {
    const root =
      locale.code === currentLocale
        ? currentData
        : projectLocale(fields, savedData ?? {}, locale.code);
    const found: Candidate[] = [];
    function visit(schema: Field[], data: Data, context: Context) {
      for (const field of schema) {
        if (
          (field.admin && "hidden" in field.admin && field.admin.hidden) ||
          ("virtual" in field && field.virtual)
        )
          continue;
        const conditionOptions = {
          user: req.user,
          blockData: context.blockData!,
          operation: savedData ? ("update" as const) : ("create" as const),
          path: context.path.split(".").filter(Boolean),
        };
        if (
          field.admin?.condition &&
          !field.admin.condition(root, data, conditionOptions)
        )
          continue;
        if (field.type === "tabs") {
          for (const tab of field.tabs) {
            if (
              tab.admin?.condition &&
              !tab.admin.condition(root, data, conditionOptions)
            )
              continue;
            const tabName = "name" in tab ? tab.name : undefined;
            const tabLabel = label(tab.label, tabName ?? "");
            const next = {
              ...context,
              breadcrumbs: [...context.breadcrumbs, tabLabel],
              steps: [
                ...context.steps,
                { kind: "tab" as const, label: tabLabel },
              ],
            };
            if (tabName) {
              next.path = join(context.path, tabName);
              next.identity = join(context.identity, tabName);
            }
            const tabData = tabName ? data[tabName] : data;
            visit(tab.fields, isRecord(tabData) ? tabData : {}, next);
          }
          continue;
        }
        if (!("name" in field) || !field.name) {
          if ("fields" in field) {
            const name = label("label" in field ? field.label : undefined, "");
            visit(
              field.fields,
              data,
              field.type === "collapsible"
                ? {
                    ...context,
                    steps: [
                      ...context.steps,
                      { kind: "collapsible", label: name },
                    ],
                  }
                : context,
            );
          }
          continue;
        }
        const path = join(context.path, field.name);
        const identity = join(context.identity, field.name);
        const name = label(field.label, field.name);
        const breadcrumbs = [...context.breadcrumbs, name];
        const value = data[field.name];
        if (field.type === "group") {
          visit(field.fields, isRecord(value) ? value : {}, {
            ...context,
            path,
            identity,
            breadcrumbs,
            steps: [...context.steps, { kind: "group", path }],
          });
        } else if (
          (field.type === "array" || field.type === "blocks") &&
          Array.isArray(value)
        ) {
          value.forEach((row: unknown, index: number) => {
            if (!isRecord(row)) return;
            const block =
              field.type === "blocks"
                ? field.blocks.find(
                    (block) =>
                      typeof block !== "string" && block.slug === row.blockType,
                  )
                : undefined;
            const nested =
              field.type === "array" ? field.fields : block?.fields;
            if (!nested) return;
            const rowLabel = block
              ? label(block.labels?.singular, block.slug)
              : name;
            visit(nested, row, {
              path: join(path, String(index)),
              // IDs, rather than array positions, keep optional-field comparisons
              // correct when the current form has reordered or inserted rows.
              identity: join(
                identity,
                JSON.stringify([
                  row.id ?? `${locale.code}:${index}`,
                  row.blockType ?? "",
                ]),
              ),
              breadcrumbs: [...context.breadcrumbs, `${rowLabel} ${index + 1}`],
              steps: [...context.steps, { kind: "row", path, index }],
              blockData: field.type === "blocks" ? row : context.blockData,
            });
          });
        } else if (
          (field.type === "text" ||
            field.type === "textarea" ||
            field.type === "richText") &&
          field.localized
        ) {
          found.push({
            path,
            identity,
            label: breadcrumbs.join(" › "),
            steps: context.steps,
            required: field.required === true,
            populated: hasContent(value),
          });
        }
      }
    }
    if (savedData || locale.code === currentLocale)
      visit(fields, root, {
        path: "",
        identity: "",
        breadcrumbs: [],
        steps: [],
      });
    candidates.set(locale.code, found);
  }
  const used = new Set(
    [...candidates.values()]
      .flat()
      .filter((field) => field.populated)
      .map((field) => field.identity),
  );
  return {
    locales: locales.map((locale) => ({
      ...locale,
      available: !!savedData || locale.code === currentLocale,
      missing: (candidates.get(locale.code) ?? [])
        .filter(
          (field) =>
            !field.populated && (field.required || used.has(field.identity)),
        )
        .map(({ path, label, steps }) => ({ path, label, steps })),
    })),
  };
}
