package com.littleheroes.feature.pets

import com.littleheroes.core.data.PetKind

/*
 * Short words for the pets, snacks, gear, lands and moves the app knows. PetWordsTest checks that
 * none is missing. Something newer than this app shows the web's own words.
 */

internal val aboutWords: Map<String, Int> = mapOf(
    "1" to R.string.pets_about_1,
    "2" to R.string.pets_about_2,
    "3" to R.string.pets_about_3,
    "4" to R.string.pets_about_4,
    "5" to R.string.pets_about_5,
    "6" to R.string.pets_about_6,
    "7" to R.string.pets_about_7,
    "8" to R.string.pets_about_8,
    "9" to R.string.pets_about_9,
    "10" to R.string.pets_about_10,
    "11" to R.string.pets_about_11,
    "12" to R.string.pets_about_12,
    "13" to R.string.pets_about_13,
    "14" to R.string.pets_about_14,
    "15" to R.string.pets_about_15,
    "16" to R.string.pets_about_16,
    "17" to R.string.pets_about_17,
    "18" to R.string.pets_about_18,
    "19" to R.string.pets_about_19,
    "20" to R.string.pets_about_20,
    "21" to R.string.pets_about_21,
    "22" to R.string.pets_about_22,
    "23" to R.string.pets_about_23,
    "24" to R.string.pets_about_24,
    "crunchy_apple" to R.string.pets_about_crunchy_apple,
    "star_berry" to R.string.pets_about_star_berry,
    "honey_crunch" to R.string.pets_about_honey_crunch,
    "super_carrot" to R.string.pets_about_super_carrot,
    "glacier_mint_pop" to R.string.pets_about_glacier_mint_pop,
    "thunder_kiwi" to R.string.pets_about_thunder_kiwi,
    "forge_pretzel" to R.string.pets_about_forge_pretzel,
    "dune_date_cluster" to R.string.pets_about_dune_date_cluster,
    "moonlit_pear" to R.string.pets_about_moonlit_pear,
    "cowl_hero" to R.string.pets_about_cowl_hero,
    "crown_golden_horn" to R.string.pets_about_crown_golden_horn,
    "goggles_aviator" to R.string.pets_about_goggles_aviator,
    "tiara_phoenix" to R.string.pets_about_tiara_phoenix,
    "visor_cyber_tech" to R.string.pets_about_visor_cyber_tech,
    "cape_classic" to R.string.pets_about_cape_classic,
    "wings_meteor" to R.string.pets_about_wings_meteor,
    "jetpack_boosters" to R.string.pets_about_jetpack_boosters,
    "cloak_moonlight" to R.string.pets_about_cloak_moonlight,
    "collar_titan" to R.string.pets_about_collar_titan,
    "plate_golden_crest" to R.string.pets_about_plate_golden_crest,
    "harness_power_gem" to R.string.pets_about_harness_power_gem,
    "exosuit_cyber_plate" to R.string.pets_about_exosuit_cyber_plate,
    "boots_speed_neon" to R.string.pets_about_boots_speed_neon,
    "bands_sparkle_ankle" to R.string.pets_about_bands_sparkle_ankle,
    "pads_lava_stomp" to R.string.pets_about_pads_lava_stomp,
    "boots_quantum_striders" to R.string.pets_about_boots_quantum_striders,
    "fern_woods" to R.string.pets_about_fern_woods,
    "geode_cavern" to R.string.pets_about_geode_cavern,
    "coral_reef" to R.string.pets_about_coral_reef,
    "sunfire_summit" to R.string.pets_about_sunfire_summit,
    "trex_run" to R.string.pets_about_trex_run,
    "velociraptor_run" to R.string.pets_about_velociraptor_run,
    "stegosaurus_walks" to R.string.pets_about_stegosaurus_walks,
    "pterodactyl_takeoff" to R.string.pets_about_pterodactyl_takeoff,
    "compsognathus_prance" to R.string.pets_about_compsognathus_prance,
    "brachiosaurus_stretch" to R.string.pets_about_brachiosaurus_stretch,
    "diplodocus" to R.string.pets_about_diplodocus,
    "spinosaurus_stretch" to R.string.pets_about_spinosaurus_stretch,
)

internal val helpWords: Map<String, Int> = mapOf(
    "1" to R.string.pets_help_1,
    "2" to R.string.pets_help_2,
    "3" to R.string.pets_help_3,
    "4" to R.string.pets_help_4,
    "5" to R.string.pets_help_5,
    "6" to R.string.pets_help_6,
    "7" to R.string.pets_help_7,
    "8" to R.string.pets_help_8,
    "9" to R.string.pets_help_9,
    "10" to R.string.pets_help_10,
    "11" to R.string.pets_help_11,
    "12" to R.string.pets_help_12,
    "13" to R.string.pets_help_13,
    "14" to R.string.pets_help_14,
    "15" to R.string.pets_help_15,
    "16" to R.string.pets_help_16,
    "17" to R.string.pets_help_17,
    "18" to R.string.pets_help_18,
    "19" to R.string.pets_help_19,
    "20" to R.string.pets_help_20,
    "21" to R.string.pets_help_21,
    "22" to R.string.pets_help_22,
    "23" to R.string.pets_help_23,
    "24" to R.string.pets_help_24,
)

internal val shortSnackNames: Map<String, Int> = mapOf(
    "crunchy_apple" to R.string.pets_short_crunchy_apple,
    "star_berry" to R.string.pets_short_star_berry,
    "honey_crunch" to R.string.pets_short_honey_crunch,
    "super_carrot" to R.string.pets_short_super_carrot,
    "glacier_mint_pop" to R.string.pets_short_glacier_mint_pop,
    "thunder_kiwi" to R.string.pets_short_thunder_kiwi,
    "forge_pretzel" to R.string.pets_short_forge_pretzel,
    "dune_date_cluster" to R.string.pets_short_dune_date_cluster,
    "moonlit_pear" to R.string.pets_short_moonlit_pear,
)

internal val moveNames: Map<String, Int> = mapOf(
    "trex_run" to R.string.pets_move_trex_run,
    "velociraptor_run" to R.string.pets_move_velociraptor_run,
    "stegosaurus_walks" to R.string.pets_move_stegosaurus_walks,
    "pterodactyl_takeoff" to R.string.pets_move_pterodactyl_takeoff,
    "compsognathus_prance" to R.string.pets_move_compsognathus_prance,
    "brachiosaurus_stretch" to R.string.pets_move_brachiosaurus_stretch,
    "diplodocus" to R.string.pets_move_diplodocus,
    "spinosaurus_stretch" to R.string.pets_move_spinosaurus_stretch,
)

internal val bonusWords: Map<String, Int> = mapOf(
    "damage_boost" to R.string.pets_bonus_damage,
    "coin_boost" to R.string.pets_bonus_coin,
    "xp_boost" to R.string.pets_bonus_xp,
    "speed_boost" to R.string.pets_bonus_speed,
    "defense_boost" to R.string.pets_bonus_defense,
    "joy_boost" to R.string.pets_bonus_joy,
    "energy_boost" to R.string.pets_bonus_energy,
    "hygiene_boost" to R.string.pets_bonus_hygiene,
)

internal val stories: Map<String, List<Int>> = mapOf(
    "fern_woods" to listOf(R.string.pets_story_fern_woods_0, R.string.pets_story_fern_woods_1, R.string.pets_story_fern_woods_2),
    "geode_cavern" to listOf(R.string.pets_story_geode_cavern_0, R.string.pets_story_geode_cavern_1, R.string.pets_story_geode_cavern_2),
    "coral_reef" to listOf(R.string.pets_story_coral_reef_0, R.string.pets_story_coral_reef_1, R.string.pets_story_coral_reef_2),
    "sunfire_summit" to listOf(R.string.pets_story_sunfire_summit_0, R.string.pets_story_sunfire_summit_1, R.string.pets_story_sunfire_summit_2),
)

internal val PetKind.words: Int
    get() = when (this) {
        PetKind.Dino -> R.string.pets_kind_dino
        PetKind.Magic -> R.string.pets_kind_magic
        PetKind.Animal -> R.string.pets_kind_animal
        PetKind.Water -> R.string.pets_kind_water
        PetKind.Robot -> R.string.pets_kind_robot
        PetKind.FromParents -> R.string.pets_kind_parents
    }
