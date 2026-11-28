// Compatibility evidence for already-applied history, never runnable migrations.
// Additions require reviewing the historical registration, implementation and
// retirement. Do not infer compatibility from a timestamp or a filename pattern.
export const retiredMigrations = Object.freeze([
  // Removed from the registry and source in 2667a19e2 (#341): Payload 3
  // relationship/rich-text conversion, page migration and media alt text.
  "20241118_165700_migration",
  "20241118_173327_migration",
  "20241119_204317_migration",
  "20241207_173838_migrate_media_alt_to_texts",

  // Removed in c156524a6 (#355) after the page/text/localization transitions.
  "20241229_110109_rename_pages_collection",
  "20250412_113904_inline_banner_texts",
  "20250412_233818_inline_all_texts",
  "20250420_151225_recreate_pages_indexes",
  "20250420_170045_pathname_localized",
  "20250421_184948_fix_localized_text_fields",

  // Removed in be501689b (#357) after inline links replaced relationships.
  "20250424_201434_inline_links",

  // 309357e93 (#337) registered inline_all_texts.ts under this exact name.
  // 10fe4db58 (#344) renamed the registration to inline_all_texts; databases
  // can retain either or both names. Preserve the original applied records.
  "20250412_233818_inline_page_title",
]);
