// The battle music of the shop, by the id of the item: how many seconds one round of each tune takes. Written by scripts/music/make_tunes.py.
// The tune itself is public/assets/music/<item>.webm, and a round starts TUNE_LEAD seconds after the start of the file.
export const TUNE_LEAD = 0.25;

export const BATTLE_TUNES = Object.freeze({
  toy3d_music_jungle_drums: 34.28571,
  toy3d_music_marching_feet: 33.10344,
  toy3d_music_beach_ukulele: 36.92306,
  toy3d_music_banjo_hop: 30.47619,
  toy3d_music_robot_dance: 32.00000,
  toy3d_music_pirate_sea_song: 17.14285,
  toy3d_music_dino_stomp: 39.18367,
  toy3d_music_night_train: 30.00000,
  toy3d_music_space_synth: 32.54235,
  toy3d_music_hero_parade: 32.00000,
  turbo_groove_track: 29.09090,
  starlight_serenade_track: 38.40000,
});
