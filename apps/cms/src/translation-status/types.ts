export type FieldDestination = {
  path: string;
  label: string;
  steps: NavigationStep[];
};

export type NavigationStep =
  | { kind: "tab"; label: string }
  | { kind: "group"; path: string }
  | { kind: "row"; path: string; index: number }
  | { kind: "collapsible"; label: string };

export type TranslationStatus = {
  locales: {
    code: string;
    label: string;
    missing: FieldDestination[];
    available: boolean;
  }[];
};

export const TRANSLATIONS_UPDATED_EVENT = "cms-translations-updated";
