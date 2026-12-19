import { spawn } from 'child_process';
import os from 'os';

const failFast = process.argv.includes('--fail-fast');

function parsePositiveInt(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

function resolveConcurrency(argv, env) {
  const defaultConcurrency = Math.max(1, Math.min(4, os.availableParallelism()));
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--concurrency=')) {
      const value = parsePositiveInt(arg.slice('--concurrency='.length));
      if (value !== null) return value;
    } else if (arg === '--concurrency' && i + 1 < argv.length) {
      const value = parsePositiveInt(argv[i + 1]);
      if (value !== null) return value;
    }
  }
  const envValue = parsePositiveInt(env.TEST_CONCURRENCY);
  if (envValue !== null) return envValue;
  return defaultConcurrency;
}

const concurrency = resolveConcurrency(process.argv.slice(2), process.env);

console.log(
  `🚀 Running Full Little Hero Adventures Test Suite (concurrency=${concurrency}${failFast ? ', --fail-fast' : ''})...\n`
);

const testFiles = [
  'scratch/verify_boot_coalesce_sync_storage.mjs',
  'scratch/verify_ledger_two_device_sync.mjs',
  'scratch/verify_item_pictures.mjs',
  'scratch/verify_domain_split_client.mjs',
  'scratch/verify_domain_sync_merge.mjs',
  'scratch/verify_dirty_domain_single_pass_sync.mjs',
  'scratch/verify_domain_task_logs_bound.mjs',
  'scratch/verify_stripped_save_balances.mjs',
  'scratch/verify_single_hero_copy.mjs',
  'scratch/verify_static_path_containment.mjs',
  'scratch/verify_toothbrush_revamp.js',
  'scratch/verify_battle_duration_and_hygiene_reminders.js',
  'scratch/verify_xss_escaping.js',
  'scratch/verify_hero_hq_xss.mjs',
  'scratch/verify_single_notify_per_action.js',
  'scratch/verify_waypoint_breadcrumb_cleared_on_abandon.js',
  'scratch/verify_waypoint_breadcrumb_survives_retry.js',
  'scratch/verify_bedtime_waypoint_marks_done.js',
  'scratch/verify_background_timers_cleared_on_navigate.js',
  'scratch/verify_battle_points_fix.js',
  'scratch/verify_battle_stops_on_navigation.js',
  'scratch/verify_battle_survives_cloud_sync.js',
  'scratch/verify_battle_timer_completes_on_screen.js',
  'scratch/verify_battle_hud_and_notifications.mjs',
  'scratch/verify_parent_portal_shows_battle_approval.js',
  'scratch/verify_chore_photo_preserves_aspect_ratio.js',
  'scratch/verify_multi_kid_hygiene_isolation.js',
  'scratch/verify_auth_household_restoration.js',
  'scratch/verify_no_shared_household_fallback.mjs',
  'scratch/verify_email_auth_and_pwa_errors.mjs',
  'scratch/verify_realtime_sync_and_device_revocation.js',
  'scratch/verify_live_rex_companion.js',
  'scratch/verify_approval_sync_across_devices.js',
  'scratch/verify_parent_settings_sync.mjs',
  'scratch/verify_parent_pin_validation.mjs',
  'scratch/verify_guided_pin_and_mobile_portal.mjs',
  'scratch/verify_screen_time_rules.mjs',
  'scratch/verify_rex_voice_persona.mjs',
  'scratch/verify_companion_rules_gate.mjs',
  'scratch/verify_parent_panel_tabs_render.js',
  'scratch/verify_parent_portal_domains.mjs',
  'scratch/verify_parent_panel_pr1.mjs',
  'scratch/verify_parent_panel_pr2.mjs',
  'scratch/verify_sync_payload_size.mjs',
  'scratch/verify_parent_settings_schema.mjs',
  'scratch/verify_studio_delivery_targeting.mjs',
  'scratch/verify_studio_image_budget.mjs',
  'scratch/verify_studio_escaping_and_pets.mjs',
  'scratch/verify_studio_shop_parity.mjs',
  'scratch/verify_asset_credits.mjs',
  'scratch/verify_seed_catalog_integrity.mjs',
  'scratch/verify_two_kids_same_task.mjs',
  'scratch/verify_pending_approval_repair_push.mjs',
  'scratch/verify_pet_stats_isolated_per_kid.mjs',
  'scratch/verify_per_hero_journey_records.mjs',
  'scratch/verify_custom_pets_persist.mjs',
  'scratch/verify_custom_pet_lookups.mjs',
  'scratch/verify_custom_pet_profile_resolver.mjs',
  'scratch/test_world_adventure_map.cjs',
  'scratch/verify_dynamic_chore_waypoints.mjs',
  'scratch/test_bedtime_storybook.cjs',
  'scratch/test_user_reported_fixes.cjs',
  'scratch/test_bedtime_sanctuary.cjs',
  'scratch/verify_bedtime_back_btn.mjs',
  'scratch/test_mobile_and_avatar_fix.cjs',
  'scratch/test_firebase_storage.cjs',
  'scratch/test_digital_rewards_revamp.cjs',
  'scratch/verify_digital_rewards_complete_loop.mjs',
  'scratch/test_trophy_showcase.cjs',
  'scratch/test_battle_visual_refresh.cjs',
  'scratch/test_warrior_teeth_army_and_parent_rewards.cjs',
  'scratch/verify_toothbrush_launch_and_no_freeze.mjs',
  'scratch/verify_bedtime_quest7_sugar_fortress.mjs',
  'scratch/verify_toothbrush_enhancements_and_sky_attacks.mjs',
  'scratch/verify_agy_multi_agent_architecture.mjs',
  'scratch/verify_learning_realms_question_banks.mjs',
  'scratch/verify_boss_and_hazard_expansion.mjs',
  'scratch/verify_shrine_expansion_and_seasons.mjs',
  'scratch/verify_bedtime_moral_expansion.mjs',
  'scratch/verify_bedtime_voice_picker.mjs',
  'scratch/test_voice_service_prefetch.mjs',
  'scratch/verify_free_voice_solution_e2e.mjs',
  'scratch/adversarial_voice_invariants_challenger_2.mjs',
  'scratch/adversarial_voice_stress_harness.mjs',
  'scratch/verify_bedtime_scene_prompts.mjs',
  'scratch/verify_pet_sanctuary_treats_and_decay.mjs',
  'scratch/verify_shop_catalog_expansion.mjs',
  'scratch/verify_badge_ladders_world_map_and_learning.mjs',
  'scratch/verify_grade_level_skills_reading_font_and_sfx.mjs',
  'scratch/verify_hero_avatar_presets_expansion.mjs',
  'scratch/verify_routine_approvals_pipeline.mjs',
  'scratch/verify_fragmentation_and_rewards_fixes.mjs',
  'scratch/verify_storyweaver_lottie_pwa_voicelab.mjs',
  'scratch/verify_hero_picture_book_library.mjs',
  // 3 Existing Offline Suites (49-51):
  'scratch/verify_agy_persistent_fixes.mjs',
  'scratch/verify_name_and_memory_retention.mjs',
  'scratch/verify_rex_voice_input_hold_to_talk.mjs',
  // 3 New Milestone E2E Suites (52-54):
  'scratch/verify_multi_host_parity.mjs',
  'scratch/verify_rewards_revamp_loop_hardened.mjs',
  'scratch/verify_direct_preview_routing.mjs',
  'scratch/verify_world_map_and_minigame_approvals.mjs',
  'scratch/verify_companion_workout_fixes.mjs',
  // Milestone Dino Hero Workout E2E Suite:
  'scratch/verify_dino_workout_e2e.mjs',
  'scratch/verify_age_tier_workouts_and_logging.mjs',
  // Milestone Task & Habit Engine and Realtime Sync Suite:
  'scratch/verify_task_habit_engine_and_sync.mjs',
  // Milestone Bedtime AI Storybook Overhaul E2E Suite:
  'scratch/test_bedtime_overhaul_e2e.mjs',
  // Milestone Cloud Firestore Multi-Database & Security Rules E2E Suite:
  'scratch/verify_firestore_rules_and_sync.mjs',
  // Story Engine Suite:
  'scratch/verify_story_engine_safety.mjs',
  'scratch/verify_story_engine_pipeline.mjs',
  'scratch/verify_story_engine_ledger.mjs',
  'scratch/verify_story_engine_handler.mjs',
  'scratch/verify_story_engine_sync.mjs',
  'scratch/verify_story_memory.mjs',
  'scratch/verify_story_memory_store.mjs',
  'scratch/verify_story_seeds.mjs',
  'scratch/verify_story_seed_refresh.mjs',
  'scratch/verify_story_scenes.mjs',
  'scratch/verify_story_spine.mjs',
  'scratch/verify_image_worker.mjs',
  'scratch/verify_worker_contract.mjs',
  'scratch/verify_real_models.mjs',
  'scratch/verify_labeler_config.mjs',
  'scratch/verify_story_controls.mjs',
  'scratch/verify_story_hosts.mjs',
  'scratch/verify_companion_safety.mjs',
  // Cloudflare image Worker access control (origin allow-list, no shared key):
  'scratch/verify_cloudflare_worker_origin.mjs',
  // Starlight Arcade Classic Mini-Game Expansion Suite:
  'scratch/verify_arcade_classic_games_expansion.mjs',
  'scratch/verify_code_scanning_fixes.mjs',
  // Milestone Parent Analytics and ECharts Dashboard E2E Suite:
  'scratch/verify_parent_analytics_e2e.mjs',
  // AI Toothbrush Timer M1 Production Audit Suites (R1, R2, R3):
  'scratch/verify_ai_vision_and_fallback.mjs',
  'scratch/verify_combat_pacing_and_audio.mjs',
  // Batch 3 — Audio, Voice & Progression Hooks Suite:
  'scratch/verify_batch3_audio_voice_progression.mjs',
  // Family Raspberry Pi offline AI proxy (Piper TTS, whisper.cpp STT, ntfy alerts):
  'scratch/verify_local_pi_ai_routes.mjs',
  // Parent alerts from hosted sites (app server first, then publish-only direct to the Pi's ntfy):
  'scratch/verify_parent_alerts_hosted.mjs',
  // Static sites call App Hosting's API (CORS limited to the family's origins):
  'scratch/verify_static_sites_use_app_hosting_api.mjs',
  // App Hosting -> Pi voice relay over Funnel (token-gated) and Umami loader:
  'scratch/verify_pi_relay_and_analytics.mjs',
  // Reading help: Read-Along matching, Word Wall + Number Dash quests, tap-a-word meanings:
  'scratch/verify_reading_help.mjs',
  // Approval alerts open the parent Action Inbox (deep link behind the PIN):
  'scratch/verify_approval_alert_link.mjs',
  // Header build badge shows the real build and is visible on phones too:
  'scratch/verify_build_badge.mjs',
  // AI hero agent routes relayed from server.js to the AGY Cloud Run service:
  'scratch/verify_rex_agy_relay.mjs',
  // Rex function calling (/api/rex/agent) and the Sunday parent report (ntfy):
  'scratch/verify_rex_function_calling_and_weekly_report.mjs',
  'scratch/verify_rex_path_of_valor_and_pet_vitals.mjs',
  'scratch/verify_rex_inline_context_benchmark.mjs',
  'scratch/verify_rex_snapshot_hardening.mjs',
  'scratch/verify_fridge_calendar_rex_live_and_story_refs.mjs',
  'scratch/verify_hq_pen_models.mjs',
  // School breakfast/lunch (MealViewer), meal planner, its API, fridge card and lunch alert:
  'scratch/verify_school_meal_planner.mjs',
  // Fridge "what to wear" weather card, weather chores, district no-school days, school-days-only chores:
  'scratch/verify_weather_and_school_calendar.mjs',
  // Phonics pack: letter sounds, Dolch words, rhymes/syllables (CMU-checked), sound it out, Andika:
  'scratch/verify_phonics_pack.mjs',
  'scratch/verify_learning_views_fixes.mjs',
  'scratch/verify_hero_switch_and_view_lifecycle.mjs',
  // "Design your hero" DiceBear avatars on the Profile screen:
  'scratch/verify_hero_avatar_maker.mjs',
  // Fridge extras: NASA space picture, On this day, sunset evening look, bedtime countdown:
  'scratch/verify_fridge_extras.mjs',
  // Story character sheets: one hero + companion picture per kid, used as the reference for every story picture:
  'scratch/verify_story_character_sheets.mjs',
  'scratch/verify_picture_pose_check.mjs',
  'scratch/verify_page_weight.mjs',
  'scratch/verify_lazy_views.mjs',
  'scratch/verify_bundle_budget.mjs',
  'scratch/verify_sheet_refresh.mjs',
  'scratch/verify_story_eval.mjs',
  'scratch/verify_friend_names.mjs',
  'scratch/verify_natural_pet_colours.mjs',
  'scratch/verify_pet_light_lock.mjs',
  'scratch/verify_pet_no_green.mjs',
  'scratch/verify_worker_hardening.mjs',
  // Number Dash pictures (ten frames, number lines, base-ten blocks) and the PhET Math Lab:
  'scratch/verify_number_dash_pictures.mjs',
  // Pi voices: Kokoro bedtime story voice with words lighting up, Moonshine fast reading check:
  'scratch/verify_pi_voice_extras.mjs',
  'scratch/verify_battle_hype_voice.mjs',
  'scratch/verify_kokoro_audio_client.mjs',
  // Screen checks on the Pi after each deploy (Fridge Display + kid screens, Playwright):
  'scratch/verify_pi_screen_checks.mjs',
  // Fridge mode toggle in the header (tablets become the Fridge Display, saved per device):
  'scratch/verify_fridge_mode_toggle.mjs',
  'scratch/verify_audit_hardening.mjs',
  // Story seeds must be real story starts, not mood lines (seedRefresh.js storySparkProblems):
  'scratch/verify_story_spark_quality.mjs',
  // Kids' tablet internet via the Pi's Pi-hole: YouTube Restricted, SafeSearch, bedtime off:
  'scratch/verify_tablet_internet_guard.mjs',
  // Phase 0: Ledger bug repro & immediate sync stabilization (retries, payload slimming, furnitureOwners):
  'scratch/verify_ledger_bug_repro.mjs',
  // Phase 1: Shared ledger core (curves, ids, double-entry planner, no-float check, functions-ledger sync):
  'scratch/verify_ledger_core.mjs',
  // Canonical task alias groups match the old local copies for every caller (PR #365):
  'scratch/verify_task_alias_old_vs_new.mjs',
  'scratch/verify_ledger_core_sync.mjs',
  'scratch/verify_fallback_micro_quests_sync.mjs',
  // Phase 3: Client wallet service, ledger write paths, outbox, per-kid HQ & static balance-mutation guard:
  'scratch/verify_no_direct_balance_mutation.mjs',
  'scratch/verify_wallet_service.mjs',
  'scratch/verify_ledger_write_paths.mjs',
  // Ledger mode runs each action's own code and keeps balances on the server:
  'scratch/verify_ledger_parity.mjs',
  // Phase 6: One canonical App Hosting link, retired-host redirects, Pi kiosk URL & cache headers:
  'scratch/verify_phase6_one_link.mjs',
  // Guest preview mode, multi-child household setup, and post-setup Family Handoff wizard:
  'scratch/verify_guest_preview_and_handoff.mjs',
  // Shared ARIA dialog controller & 10 modal WCAG 2.2 Level A checks:
  'scratch/verify_modal_dialog_a11y.mjs',
  // Progressive quest-first starter dashboard & milestone-gated unlock:
  'scratch/verify_progressive_starter_dashboard.mjs',
  // Monotonic onboarding reconciliation across local boot, cloud hydration, domain lists, and authoritative wallets:
  'scratch/verify_monotonic_onboarding_reconciliation.mjs',
  // Backend health probes (/readyz, /health) and global error boundaries:
  'scratch/verify_backend_health_and_errors.mjs',
  // Native JSON structured logging across Express, Functions, Ledger, Worker, and Python AGY:
  'scratch/verify_structured_json_logging.mjs',
  // Accessibility: Ensure entry HTML documents allow native pinch zoom (WCAG 2.2 SC 1.4.4):
  'scratch/verify_viewport_zoom.mjs',
  // Admin controls moved from kid TopHeader to Parent Portal & HouseholdLinkModal parent lock guard:
  'scratch/verify_admin_controls_parent_portal.mjs',
  // Pet ownership store guard & inline Habit Coin unlock in PetSanctuaryView:
  'scratch/verify_pet_store_guard_inline_unlock.mjs',
  // AudioWorklet off-thread DSP live voice capture pipeline:
  'scratch/verify_audioworklet_live_capture.mjs',
  // Dance Party in-place DOM updates (rhythm pads, Color Dash, Disco Challenge, Echo Match):
  'scratch/verify_dance_party_in_place_updates.mjs',
  // chatWithPet authentication, household membership, and hero ownership guards:
  'scratch/verify_chat_with_pet_auth.mjs',
  // Daytime context pipeline with selectable story chips:
  'scratch/verify_daytime_story_chips.mjs',
  // Scoped householdReader reads, time-bounded task_logs queries, parity & benchmarks:
  'scratch/verify_household_scoped_reads.mjs',
  // Composable canvas lifecycle & rendering helpers (WebGL detection, RAF loop, sprite cache, cartoon eyes):
  'scratch/verify_canvas_helpers.mjs',
  // Fail-closed safety moderation and structured fallback telemetry across all 5 modules:
  'scratch/verify_fail_closed_safety_telemetry.mjs',
  // Icon accessibility guard (aria-hidden on decorative Material Symbols + aria-label on icon-only buttons):
  'scratch/verify_icon_accessibility.mjs',
  // Server-managed co-parent invites and automatic email discovery:
  'scratch/verify_coparent_invites.mjs',
  // Structured usage logs and threshold ntfy alerts across all 5 runtimes:
  'scratch/verify_usage_logs_and_ntfy_alerts.mjs',
  // Auth wall modal & join validation hardening:
  'scratch/verify_auth_wall_hardening.mjs',
  // Performance: HTTP revalidation, lazy server imports & parallel wallet hydration:
  'scratch/verify_perf_revalidation_and_hydration.mjs',
  // Household onboarding validation, 13-char sync codes, and avatar-click draft preservation:
  'scratch/verify_household_onboarding_validation.mjs',
  // W3C Trace Context middleware, tracedFetch relay wrapper, CORS, Worker & frontend trace headers:
  'scratch/verify_trace_middleware_and_relays.mjs',
  // Unified stream lifecycle supervisor, WebSocket heartbeats, circuit breaking & telemetry endpoints:
  'scratch/verify_stream_lifecycle_supervisor.mjs',
  // Accessibility: native buttons and stretched primary-action cards (WCAG 2.2 SC 2.1.1, 4.1.2, 2.4.7):
  'scratch/verify_a11y_native_buttons.mjs',
  // Global focus-visible ring tokens, no bare outline suppression, no mouse-click button rings (WCAG 2.2 SC 2.4.7):
  'scratch/verify_focus_visible_tokens.mjs',
  // Slim catalog serialization, lightweight navigate() persistence, and 350ms debounced cloud sync:
  'scratch/verify_slim_catalog_and_debounced_sync.mjs',
  // Shared form field and accessible image helpers + static accessibility regression scan:
  'scratch/verify_form_field_and_image_helpers.mjs',
  // Shared vanilla JS ARIA primitives with roving tabindex:
  'scratch/verify_aria_controls.mjs',
  // Shared adjustable timer controller & WCAG 2.2.1 timing controls across 5 flows:
  'scratch/verify_adjustable_timers.mjs',
  // Shared persistent live-region announcer (WCAG 2.2 SC 4.1.3):
  'scratch/verify_aria_live_regions.mjs',
  // Per-hero personalization profile & closed-loop report steering:
  'scratch/verify_per_hero_personalization_and_steering.mjs',
  // Shared sensor permission service with pre-flight primers & recovery (Toothbrush Battle + Chore Photo Proof):
  'scratch/verify_sensor_permission_primers.mjs',
  // Shared microphone helper & inline permission primers (Read-Along + Parent Portal Studio + BrushAudioAnalyzer):
  'scratch/verify_mic_permission_primers.mjs',
  // PWA app-shell precaching, runtime chunk/Lottie caching, and deferred SW registration:
  'scratch/verify_pwa_shell_precache.mjs',
  // WCAG 2.2 SC 2.5.3 Label in Name regression checks:
  'scratch/verify_label_in_name.mjs',
  // Guided first-visit hero setup wizard & inline profile editing:
  'scratch/verify_onboarding_and_inline_profile_edit.mjs',
  // Focus habit starter seeding, Dashboard promotion & compact 3-step mobile wizard:
  'scratch/verify_focus_habits_and_mobile_wizard.mjs',
  // First-party error telemetry beacon, reportError helper, and silent-catch lint guard:
  'scratch/verify_error_telemetry.mjs',
  // Sanctuary hub consolidation, unified 4-slot gear state, legacy redirects & ProfileView theme dedup:
  'scratch/verify_sanctuary_hub_and_gear_consolidation.mjs',
  // Client-side per-child adaptive mastery engine and spaced-repetition router:
  'scratch/verify_adaptive_mastery_engine.mjs',
  'scratch/verify_adaptive_tiers_persistence.mjs',
  // Unified async state, Shop catalog lookup & affordability, & Fridge Display resilience:
  'scratch/verify_unified_async_catalog_feedback.mjs',
  // Habit-first dashboard reorder, duplicate removal, and mobile Hero HQ header button:
  'scratch/verify_dashboard_habit_first.mjs',
  // Raspberry Pi systemd OnFailure alerts, strict exits, fridge kiosk supervision & deploy hardening:
  'scratch/verify_pi_alerts_and_strict_exits.mjs',
  // Subagent auth, hero ownership, and pre-AI cooldown hardening:
  'scratch/verify_subagents_auth_cooldown.mjs',
  // Parallel fridge, calendar, and household fetches + in-flight deduplication:
  'scratch/verify_parallel_fetches.mjs',
  // Opt-in PR previews ("preview" label) and channel cleanup on close:
  'scratch/verify_pr_preview_opt_in.mjs',
  // Read-only workflow token defaults; write access only in the jobs that publish:
  'scratch/verify_workflow_permissions.mjs',
  // Unified shell sync status pill/popover, safe offline recovery, and prompted PWA updates:
  'scratch/verify_shell_sync_offline_updates.mjs',
  // Nightly security fix only reports alerts as fixed once npm audit agrees:
  'scratch/verify_security_remediate_audit.mjs',
  // Accessibility: shared semantic accent button & badge contrast utilities (WCAG 2.2 SC 1.4.3):
  'scratch/verify_accent_button_contrast.mjs',
  // Accessibility: semantic muted text, placeholder, and empty-slot contrast utilities & guard (WCAG 2.2 SC 1.4.3, 1.4.11):
  'scratch/verify_muted_contrast.mjs',
  // Authoritative household bootstrap & full passkey lifecycle:
  'scratch/verify_passkey_lifecycle.mjs',
  // Shared AppShell wrapper, skip-link, route announcer, and main/h1 DOM invariants:
  'scratch/verify_app_shell_landmarks.mjs',
  // Battle media controller (immediate start, YouTube PiP offline fallback, audio arbitration, victory teardown):
  'scratch/verify_battle_media_controller.mjs',
  // Unified household creation and child personalization setup flow:
  'scratch/verify_unified_household_personalization.mjs',
  // Centralized route manifest, History API & title sync, and compact mobile chrome:
  'scratch/verify_route_manifest_and_mobile_chrome.mjs',
  // Unified pet catalog resolution, Sanctuary roster live counts, and switch-modal unlock flows:
  'scratch/verify_pet_catalog_and_unlock_flows.mjs',
  // Firebase emulator tests refuse to run unless FIRESTORE_EMULATOR_HOST points at a local emulator:
  'scratch/verify_emulator_guard.mjs',
  // Unified structured security logging across server, meals API, Gemini rate limiters, and Cloudflare Worker:
  'scratch/verify_security_audit_and_logging.mjs',
  // Unified per-hero personalization resolver, tier sync, onboarding, ProfileView & feature wiring:
  'scratch/verify_unified_hero_personalization.mjs',
  // Unified quest card voice guidance & isolated completion/AR buttons:
  'scratch/verify_quest_card_voice_isolation.mjs',
  // Tests never initialize the Firebase web SDK against the live project:
  'scratch/verify_no_live_firebase_in_tests.mjs',
  // Firebase ID token & household membership auth on POST /api/calendar/plan and Pi relay isolation:
  'scratch/verify_calendar_plan_auth.mjs',
  // Docked companion cheer in TopHeader & shell accessibility guards:
  'scratch/verify_shell_a11y_and_docked_companion.mjs',
  // In-app Calm Motion / reduced-motion toggle, CSS rules, and shared utility:
  'scratch/verify_reduced_motion.mjs',
  // Centralized hero-switch teardown hooks & explicit heroId attribution:
  'scratch/verify_hero_switch_teardown_and_attribution.mjs',
  // Coalesced resume sync, 5-minute presence freshness guard, and walletService refresh guards:
  'scratch/verify_resume_sync_guards.mjs',
  // Bedtime Storybook stage lifecycle guards, error recovery, auto-advance pill sync, and Bookshelf blocks:
  'scratch/verify_bedtime_stage_lifecycle_and_blocks.mjs',
  // Unified Hero HQ 2D figurine stage, empty pedestal pinning, timer teardown, and per-hero ledger parity:
  'scratch/verify_hero_hq_stage_and_state.mjs',
  // Pet Detail XSS sanitization, safe image URL fallback, and numeric vital/bonus coercion:
  'scratch/verify_pet_detail_xss.mjs',
  // SettingsTabPanel Kids section hero ID HTML attribute escaping:
  'scratch/verify_kids_settings_hero_id_escaping.mjs',
  // Inline per-child heroIds assignment chips in Task Manager and store:
  'scratch/verify_task_hero_assignment_chips.mjs',
  // Dino Workout live DOM updates, phase hydration, paused 3D remounts, tier-scaled circuit rewards & auto-advancing water breaks:
  'scratch/verify_dino_workout_live_dom_and_circuit.mjs',
  // Docs vs CI parity guard (AGENTS.md and CLAUDE.md stay aligned with ci.yml and functions/package.json):
  'scratch/verify_docs_ci_parity.mjs',
  // Accessible battle PiP controls, mute sync, and live announcer captions (WCAG 2.2 SC 1.4.2, 1.2.1, 1.2.2, 4.1.2):
  'scratch/test_battle_audio_a11y.mjs',
];

const TIMEOUT_MS = 180000;
const KILL_GRACE_MS = 5000;

// Scripts that share mutable workspace state (such as rebuilding/inspecting dist/)
// run sequentially after the parallel worker pool to prevent cross-test races.
const serialTests = new Set([
  'scratch/verify_bundle_budget.mjs',
  'scratch/verify_perf_revalidation_and_hydration.mjs',
  'scratch/verify_pwa_shell_precache.mjs',
]);

// No test may reach the live Firebase project: src/config/firebase.js skips the web SDK
// when this is set (it ignores FIRESTORE_EMULATOR_HOST otherwise). The live opt-in is
// dropped so a developer's shell setting can't leak into the suite.
const childEnv = { ...process.env, LITTLE_HEROES_OFFLINE_TESTS: '1' };
delete childEnv.LITTLE_HEROES_LIVE_FIREBASE;
const formatDuration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`);

function runTestScript(file) {
  return new Promise((resolve) => {
    const startMs = Date.now();
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;
    let timedOut = false;
    let killTimer = null;

    const child = spawn('node', [file], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    });

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (!settled) {
          child.kill('SIGKILL');
        }
      }, KILL_GRACE_MS);
      killTimer.unref();
    }, TIMEOUT_MS);
    timeoutTimer.unref();

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        file,
        durationMs: Date.now() - startMs,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks),
        timedOut,
        ...result,
      });
    };

    child.on('error', (error) => {
      finish({ exitCode: null, signal: null, error });
    });

    child.on('close', (code, signal) => {
      finish({ exitCode: code, signal, error: null });
    });
  });
}

let passedCount = 0;
const failedTests = [];
const timedOutTests = [];
const suiteStartMs = Date.now();
let stopScheduling = false;

function recordAndFlushResult(result) {
  const { file, durationMs, stdout, stderr, timedOut, exitCode, signal, error } = result;
  console.log(`\n▶️  Executing: ${file} (${formatDuration(durationMs)})`);
  if (stdout.length > 0) {
    process.stdout.write(stdout);
    if (stdout[stdout.length - 1] !== 0x0a) process.stdout.write('\n');
  }
  if (stderr.length > 0) {
    process.stderr.write(stderr);
    if (stderr[stderr.length - 1] !== 0x0a) process.stderr.write('\n');
  }

  if (timedOut) {
    console.error(`❌ Test timed out after 180s: ${file} (${formatDuration(durationMs)})`);
    timedOutTests.push({ file, error: 'ETIMEDOUT', durationMs });
    if (failFast) stopScheduling = true;
    return;
  }

  if (error) {
    const errorCode = error.code || error.message;
    console.error(`❌ Test failed to execute: ${file} (Error: ${errorCode}, ${formatDuration(durationMs)})`);
    failedTests.push({ file, exitCode, error: errorCode, durationMs });
    if (failFast) stopScheduling = true;
    return;
  }

  if (exitCode !== 0) {
    const reason = signal ? `Signal: ${signal}` : `Exit code: ${exitCode}`;
    console.error(`❌ Test failed: ${file} (${reason}, ${formatDuration(durationMs)})`);
    failedTests.push({ file, exitCode, signal, durationMs });
    if (failFast) stopScheduling = true;
    return;
  }

  passedCount += 1;
}

const parallelQueue = testFiles.filter((file) => !serialTests.has(file));
const serialQueue = testFiles.filter((file) => serialTests.has(file));

let nextParallelIndex = 0;
async function worker() {
  while (!stopScheduling && nextParallelIndex < parallelQueue.length) {
    const index = nextParallelIndex;
    nextParallelIndex += 1;
    const file = parallelQueue[index];
    const result = await runTestScript(file);
    recordAndFlushResult(result);
  }
}

const workerCount = Math.min(concurrency, parallelQueue.length);
await Promise.all(Array.from({ length: workerCount }, () => worker()));

for (const file of serialQueue) {
  if (stopScheduling) break;
  const result = await runTestScript(file);
  recordAndFlushResult(result);
}

const totalCount = testFiles.length;
const executedCount = passedCount + failedTests.length + timedOutTests.length;
const skippedCount = totalCount - executedCount;
const totalDurationMs = Date.now() - suiteStartMs;

console.log('\n============================================================');
console.log('📊 Test Suite Summary');
console.log('============================================================');
console.log(`Total:     ${totalCount}`);
console.log(`Passed:    ${passedCount}`);
console.log(`Failed:    ${failedTests.length}`);
console.log(`Timed out: ${timedOutTests.length}`);
if (skippedCount > 0) {
  console.log(`Skipped:   ${skippedCount} (--fail-fast)`);
}
console.log(`Duration:  ${formatDuration(totalDurationMs)}`);

if (failedTests.length > 0) {
  console.error('\nFailed scripts:');
  for (const entry of failedTests) {
    const detail = entry.error
      ? `error ${entry.error}`
      : entry.signal
        ? `signal ${entry.signal}`
        : `exit code ${entry.exitCode}`;
    console.error(`  - ${entry.file} (${detail}, ${formatDuration(entry.durationMs)})`);
  }
}

if (timedOutTests.length > 0) {
  console.error('\nTimed out scripts:');
  for (const entry of timedOutTests) {
    console.error(`  - ${entry.file} (${entry.error}, ${formatDuration(entry.durationMs)})`);
  }
}

if (failedTests.length > 0 || timedOutTests.length > 0 || passedCount !== totalCount) {
  console.error('\n❌ Test suite failed.');
  process.exit(1);
} else {
  console.log('\n🎉 ALL TEST SUITES PASSED SUCCESSFULLY!');
  process.exit(0);
}

