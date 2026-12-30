// The battle is drawn in its own units and stretched to the screen. Wide screens
// use a stage 800 units high, tall ones a stage 800 units wide.
const WIDE = {
  W: 1280,
  H: 800,
  TX: 372,
  TY: 640,
  TS: 0.98,
  GY: 706,
  BX: 590,
  BY: 375,
  BS: 590,
  PX: -250,
  PY: 0,
  PT: 0.2,
  BPX: -200,
  BPY: -20,
  PB: 0
};
const TALL = {
  W: 800,
  H: 1280,
  TX: 300,
  TY: 985,
  TS: 0.95,
  GY: 1052,
  BX: 400,
  BY: 610,
  BS: 690,
  PX: 0,
  PY: -530,
  PT: 0,
  BPX: 0,
  BPY: -385,
  PB: 0.42
};

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** Sizes and positions for a stage shown at width x height pixels. */
export function battleLayout(width, height) {
  const shape = width > 0 && height > 0 ? width / height : 1.6;
  const wide = shape >= 1.15;
  const base = wide ? WIDE : TALL;
  const own = base.W / base.H;
  // Grow the stage along whichever side has room to spare, never squash it.
  const W = Math.round(shape > own ? base.H * Math.min(shape, 3) : base.W);
  const H = Math.round(shape > own ? base.H : base.W / Math.max(shape, 0.4));
  const dx = (W - base.W) / 2;
  const dy = H - base.H;
  return {
    ...base,
    W,
    H,
    wide,
    TX: base.TX + clamp(dx * 0.35, 0, 130),
    TY: base.TY + dy,
    GY: base.GY + dy,
    BX: base.BX + dx,
    BY: base.BY + dy * 0.5,
    PY: base.PY - dy * 0.6,
    BPY: base.BPY - dy * 0.35,
    PX: base.PX - (wide ? dx * 0.4 : 0),
    BPX: base.BPX - (wide ? dx * 0.4 : 0),
    songBig: wide ? [330 + dx, 110, 620, 349] : [90 + dx, 250, 620, 349],
    songSmall: wide ? [904 + dx * 2, 96, 356, 200] : [424 + dx * 2, 96, 356, 200]
  };
}
