// Compatibility evidence for already-applied history, never runnable migrations.
// Additions require reviewing the historical registration, implementation and
// retirement. Do not infer compatibility from a timestamp or a filename pattern.
export const retiredMigrations = Object.freeze([
  // Payload 2 discovered these registrations by filename in cms/src/migrations.
  // The implementation/registration audit is in docs/snapshot-migration-audit.md.
  // Retired in 434cc26d2 (#156), after globals/blocks and Media transitions.
  "20240517_172451_inline_carousel_items",
  "20240518_113511_localize_home_slides_image_alt",
  "20240518_162012_add_imagekit_base_url",
  "20240518_202040_add_brands",
  "20240519_100926_add_socials",
  "20240519_103929_add_link_groups",
  "20240519_175440_add_newsletter_group",
  "20240519_191245_simplify_accommodation_cards_model",
  "20240520_101732_move_about_us_to_story_block",
  "20240520_123809_move_santa_marta_to_block",
  "20240520_130249_move_accommodations_to_block",
  "20240520_132709_move_intro_to_block",
  "20240520_141051_move_features_to_block",
  "20240528_121736_introduce_home_hero_block",
  "20240528_134301_introduce_azul_hero_block",
  "20240528_203900_refactor_slides_structure",
  "20240529_180656_refactor_conditionals",
  "20240529_195151_move_image_in_accommodation_selector",
  "20240529_202017_refactor_image_with_floating_text",
  "20240530_181233_migrate_to_pages_collection",
  "20240530_193039_refactor_banner",
  "20240601_114127_dynamic_pages",
  "20240602_070222_refactor_features",
  "20240602_163622_refactor_story",
  "20240623_135249_movo_logo_url",
  "20240623_135721_move_preview_image_url",
  "20241012_155826_make_story_image_optional",
  "20241014_175128_persist_image_aspect_ratio",
  "20241019_201305_migrate_to_link_field",

  // Retired in 35978799f (#187), when Payload 3 replaced the Payload 2 loader.
  "20241027_072210_migrate_brand_logo_to_new_image_field",
  "20241027_111124_migrate_hero_video_block_to_media",
  "20241027_113815_migrate_room_list_block_to_media",
  "20241027_165649_migrate_hero_heading_to_media",
  "20241027_180619_migrate_wide_image_to_media",
  "20241027_183911_migrate_image_with_floating_text_to_media",
  "20241027_194945_migrate_slides_block_to_media",
  "20241028_113438_migrate_features_to_media",
  "20241028_115237_migrate_accommodation_selector_to_media",
  "20241028_121133_migrate_story_to_media",
  "20241028_132112_reset_user_preferences",
  "20241029_140705_migrate_to_new_cta",
  "20241029_200732_rename_number_of_columns_field",
  "20241102_162355_introduce_banner_collection",
  "20241102_212021_mover_footer_links_to_brand",
  "20241103_221130_migrate_to_texts",
  "20241105_184614_migrate_to_new_texts_and_links",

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
