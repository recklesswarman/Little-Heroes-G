// Everything the brushing battle says, plays and shows: recorded lines (sprite
// sheets in public/assets/battle), villains, places and difficulty levels.
// `at` maps a line id to [start, length] in seconds inside its sound file.

export const BATTLE_ASSET_FOLDER = 'assets/battle/';

export const SOUNDS = {
  rex: {
    file: 'sound-rex.webm',
    at: {
      start0: [0.096, 1.768],
      start1: [1.964, 1.313],
      z40: [3.377, 2.982],
      z00: [6.46, 1.754],
      z30: [8.314, 2.708],
      z10: [11.122, 2.021],
      z20: [13.242, 1.68],
      hit0: [15.023, 0.636],
      hit1: [15.759, 1.04],
      hit2: [16.899, 0.652],
      hit3: [17.651, 0.718],
      hit4: [18.468, 0.963],
      hit5: [19.531, 0.941],
      hit6: [20.572, 0.889],
      hit7: [21.561, 0.867],
      streak0: [22.528, 0.824],
      streak1: [23.452, 0.984],
      streak2: [24.536, 1.066],
      streak3: [25.702, 1.149],
      streak4: [26.95, 1.01],
      streak5: [28.06, 1.004],
      idle0: [29.164, 1.036],
      idle1: [30.3, 1.241],
      idle2: [31.641, 0.942],
      idle3: [32.683, 1.047],
      idle4: [33.83, 1.554],
      idle5: [35.484, 1.371],
      idle6: [36.955, 1.284],
      idle7: [38.339, 1.122],
      idle8: [39.561, 1.643],
      idle9: [41.304, 1.273],
      candy0: [42.677, 1.137],
      candy1: [43.914, 1.346],
      bugs0: [45.361, 1.153],
      bugs1: [46.614, 1.262],
      wall0: [47.976, 1.539],
      wallwin0: [49.615, 1.225],
      star0: [50.94, 1.392],
      starwin0: [52.432, 1.48],
      startry0: [54.013, 1.616],
      power0: [55.729, 1.321],
      p00: [57.15, 0.777],
      p10: [58.027, 1.016],
      p20: [59.143, 0.86],
      dizzy0: [60.103, 1.427],
      dizzy1: [61.631, 2.159],
      missed0: [63.89, 1.536],
      blast0: [65.526, 1.616],
      blastgo0: [67.242, 0.804],
      shield0: [68.146, 0.677],
      stop0: [68.924, 2.675],
      back0: [71.698, 1.453],
      rage0: [73.251, 1.501],
      rage1: [74.852, 1.449],
      ten0: [76.401, 1.644],
      brush0: [78.145, 1.381],
      win0: [79.626, 1.67],
      win1: [81.395, 1.767],
      away0: [83.262, 1.75],
      peek0: [85.113, 1.81],
      peekwin0: [87.023, 0.863],
      spwin0: [87.986, 1.181],
      yay0: [89.267, 0.427],
      yay1: [89.795, 0.57],
      rinse0: [90.464, 1.11],
      floss0: [91.675, 2.839],
      floss20: [94.614, 2.203],
      song0: [96.917, 1.252],
      s00: [98.269, 1.695],
      s10: [100.065, 1.316],
      s20: [101.481, 1.891],
      s30: [103.471, 1.738],
      s40: [105.309, 1.496],
      s50: [106.905, 1.524],
      s60: [108.528, 2.399],
      s70: [111.028, 1.174],
      s80: [112.301, 1.66],
      s90: [114.061, 1.963],
      s100: [116.123, 1.592],
      s110: [117.815, 1.924],
      s120: [119.839, 1.575],
      s130: [121.514, 2.138],
      n80: [123.752, 1.053],
      n90: [124.905, 1.089],
      n100: [126.093, 0.983],
      n110: [127.177, 1.09],
      n120: [128.367, 1.187],
      n130: [129.654, 1.093],
      n00: [130.847, 0.939],
      n10: [131.887, 0.949],
      n20: [132.936, 0.968],
      n30: [134.004, 1.0],
      n40: [135.104, 0.942],
      n50: [136.147, 1.05],
      n60: [137.297, 0.96],
      n70: [138.358, 1.02],
      s140: [139.681, 2.068],
      n140: [141.95, 1.404]
    }
  },
  fx: {
    file: 'sound-fx.webm',
    at: {
      shot0: [0.096, 0.15],
      foam0: [0.346, 0.3],
      shot1: [0.746, 0.15],
      foam1: [0.996, 0.3],
      shot2: [1.396, 0.15],
      foam2: [1.646, 0.3],
      cannon: [2.046, 0.38],
      beam: [2.526, 0.24],
      pop: [2.866, 0.08],
      splat: [3.046, 0.32],
      zap: [3.466, 0.21],
      shield: [3.776, 0.52],
      bounce: [4.396, 0.26],
      blast: [4.756, 1.62],
      jelly: [6.476, 0.22],
      smash: [6.796, 0.52],
      star: [7.416, 0.19],
      starwin: [7.706, 0.42],
      power: [8.226, 0.42],
      stun: [8.746, 0.89],
      slam: [9.736, 0.72],
      whoosh: [10.556, 0.52],
      wipe: [11.176, 0.3],
      scrub: [11.576, 0.85],
      beat: [12.526, 0.18],
      bonk: [12.806, 0.18],
      tick: [13.086, 0.13],
      go: [13.316, 0.32],
      win: [13.736, 1.38],
      v0a: [15.216, 0.18],
      v0b: [15.496, 0.21],
      v0c: [15.806, 0.27],
      v1a: [16.176, 0.26],
      v1b: [16.536, 0.3],
      v1c: [16.936, 0.27],
      v2a: [17.306, 0.13],
      v2b: [17.536, 0.2],
      v2c: [17.836, 0.2],
      v3a: [18.136, 0.231],
      v3b: [18.467, 0.32],
      v3c: [18.887, 0.25],
      v4a: [19.237, 0.34],
      v4b: [19.677, 0.35],
      v4c: [20.127, 0.265],
      v5a: [20.492, 0.211],
      v5b: [20.803, 0.28],
      v5c: [21.183, 0.204],
      v6a: [21.487, 0.37],
      v6b: [21.957, 0.32],
      v6c: [22.377, 0.34],
      v7a: [22.817, 0.18],
      v7b: [23.097, 0.3],
      v7c: [23.497, 0.19],
      v0r: [23.787, 0.82],
      v1r: [24.707, 1.12],
      v2r: [25.927, 0.92],
      v3r: [26.947, 1.22],
      v4r: [28.267, 0.92],
      v5r: [29.287, 1.02],
      v6r: [30.407, 1.12],
      v7r: [31.627, 1.22],
      v8a: [32.947, 0.3],
      v8b: [33.347, 0.32],
      v8c: [33.767, 0.28],
      v9a: [34.147, 0.25],
      v9b: [34.497, 0.2],
      v9c: [34.797, 0.199],
      v10a: [35.095, 0.42],
      v10b: [35.615, 0.21],
      v10c: [35.925, 0.25],
      v11a: [36.275, 0.18],
      v11b: [36.555, 0.26],
      v11c: [36.915, 0.22],
      v12a: [37.235, 0.32],
      v12b: [37.655, 0.28],
      v12c: [38.035, 0.27],
      v13a: [38.405, 0.18],
      v13b: [38.685, 0.22],
      v13c: [39.005, 0.27],
      v8r: [39.375, 1.02],
      v9r: [40.495, 0.72],
      v10r: [41.315, 1.42],
      v11r: [42.835, 0.82],
      v12r: [43.755, 1.12],
      v13r: [44.975, 1.22],
      // The Slushie grunts with the Sour Scorpion's sounds.
      v14a: [36.275, 0.18],
      v14b: [36.555, 0.26],
      v14c: [36.915, 0.22],
      v14r: [42.835, 0.82]
    }
  },
  v0: {
    file: 'sound-v0.webm',
    at: {
      intro0: [0.096, 3.485],
      taunt0: [3.681, 1.27],
      taunt1: [5.051, 0.977],
      taunt2: [6.128, 1.091],
      special0: [7.319, 0.913],
      hurt0: [8.332, 0.88],
      hurt1: [9.312, 0.951],
      hurt2: [10.362, 0.508],
      rage0: [10.97, 1.11],
      dizzy0: [12.18, 1.204],
      away0: [13.484, 1.426],
      thanks0: [15.01, 1.327]
    }
  },
  v1: {
    file: 'sound-v1.webm',
    at: {
      intro0: [0.096, 3.326],
      taunt0: [3.522, 2.228],
      taunt1: [5.85, 1.568],
      taunt2: [7.517, 1.824],
      special0: [9.442, 1.791],
      hurt0: [11.332, 1.439],
      hurt1: [12.872, 1.235],
      hurt2: [14.207, 1.384],
      rage0: [15.691, 2.478],
      dizzy0: [18.269, 1.672],
      away0: [20.042, 1.728],
      thanks0: [21.87, 2.442]
    }
  },
  v2: {
    file: 'sound-v2.webm',
    at: {
      intro0: [0.096, 3.061],
      taunt0: [3.257, 1.461],
      taunt1: [4.818, 1.974],
      taunt2: [6.892, 1.196],
      special0: [8.188, 1.393],
      hurt0: [9.681, 1.145],
      hurt1: [10.926, 1.194],
      hurt2: [12.22, 1.661],
      rage0: [13.982, 1.858],
      dizzy0: [15.94, 1.593],
      away0: [17.633, 2.097],
      thanks0: [19.83, 2.757]
    }
  },
  v3: {
    file: 'sound-v3.webm',
    at: {
      intro0: [0.096, 3.005],
      taunt0: [3.201, 1.257],
      taunt1: [4.558, 1.869],
      taunt2: [6.527, 1.925],
      special0: [8.552, 1.17],
      hurt0: [9.823, 1.519],
      hurt1: [11.442, 1.082],
      hurt2: [12.623, 1.704],
      rage0: [14.427, 1.325],
      dizzy0: [15.852, 1.468],
      away0: [17.42, 2.333],
      thanks0: [19.853, 2.127]
    }
  },
  v4: {
    file: 'sound-v4.webm',
    at: {
      intro0: [0.096, 2.3],
      taunt0: [2.496, 0.97],
      taunt1: [3.566, 0.927],
      taunt2: [4.593, 1.128],
      special0: [5.821, 0.823],
      hurt0: [6.744, 0.885],
      hurt1: [7.729, 0.986],
      hurt2: [8.815, 0.858],
      rage0: [9.773, 0.778],
      dizzy0: [10.651, 0.821],
      away0: [11.571, 0.878],
      thanks0: [12.549, 1.404]
    }
  },
  v5: {
    file: 'sound-v5.webm',
    at: {
      intro0: [0.096, 3.349],
      taunt0: [3.545, 1.881],
      taunt1: [5.525, 1.293],
      taunt2: [6.919, 1.101],
      special0: [8.12, 1.342],
      hurt0: [9.562, 1.288],
      hurt1: [10.951, 1.081],
      hurt2: [12.131, 1.391],
      rage0: [13.623, 1.875],
      dizzy0: [15.598, 1.151],
      away0: [16.849, 2.26],
      thanks0: [19.208, 2.576]
    }
  },
  v6: {
    file: 'sound-v6.webm',
    at: {
      intro0: [0.096, 2.934],
      taunt0: [3.13, 1.799],
      taunt1: [5.029, 1.339],
      taunt2: [6.467, 1.601],
      special0: [8.168, 1.362],
      hurt0: [9.63, 1.776],
      hurt1: [11.506, 1.191],
      hurt2: [12.797, 1.601],
      rage0: [14.499, 1.541],
      dizzy0: [16.14, 1.492],
      away0: [17.732, 1.709],
      thanks0: [19.541, 1.597]
    }
  },
  v7: {
    file: 'sound-v7.webm',
    at: {
      intro0: [0.096, 4.092],
      taunt0: [4.288, 2.023],
      taunt1: [6.411, 1.462],
      taunt2: [7.973, 1.809],
      special0: [9.883, 1.628],
      hurt0: [11.611, 1.363],
      hurt1: [13.073, 1.143],
      hurt2: [14.316, 1.329],
      rage0: [15.745, 1.722],
      dizzy0: [17.567, 1.578],
      away0: [19.245, 1.768],
      thanks0: [21.114, 2.355]
    }
  },
  v8: {
    file: 'sound-v8.webm',
    at: {
      intro0: [0.096, 2.924],
      taunt0: [3.12, 0.973],
      taunt1: [4.193, 1.312],
      taunt2: [5.606, 0.953],
      special0: [6.659, 0.967],
      hurt0: [7.726, 1.018],
      hurt1: [8.844, 1.242],
      hurt2: [10.186, 1.093],
      rage0: [11.379, 1.049],
      dizzy0: [12.528, 1.365],
      away0: [13.993, 1.93],
      thanks0: [16.023, 1.828]
    }
  },
  v9: {
    file: 'sound-v9.webm',
    at: {
      intro0: [0.096, 2.83],
      taunt0: [3.026, 1.833],
      taunt1: [4.959, 1.057],
      taunt2: [6.116, 2.062],
      special0: [8.278, 1.276],
      hurt0: [9.654, 1.221],
      hurt1: [10.975, 1.487],
      hurt2: [12.562, 1.483],
      rage0: [14.145, 1.263],
      dizzy0: [15.507, 1.711],
      away0: [17.318, 2.096],
      thanks0: [19.514, 2.403]
    }
  },
  v10: {
    file: 'sound-v10.webm',
    at: {
      intro0: [0.096, 3.821],
      taunt0: [4.017, 1.784],
      taunt1: [5.901, 1.724],
      taunt2: [7.725, 2.613],
      special0: [10.439, 1.473],
      hurt0: [12.012, 1.407],
      hurt1: [13.518, 1.744],
      hurt2: [15.363, 1.712],
      rage0: [17.175, 2.025],
      dizzy0: [19.3, 2.12],
      away0: [21.52, 2.394],
      thanks0: [24.014, 2.52]
    }
  },
  v11: {
    file: 'sound-v11.webm',
    at: {
      intro0: [0.096, 2.207],
      taunt0: [2.403, 1.064],
      taunt1: [3.567, 1.391],
      taunt2: [5.058, 1.602],
      special0: [6.76, 1.032],
      hurt0: [7.891, 1.133],
      hurt1: [9.124, 1.332],
      hurt2: [10.556, 1.329],
      rage0: [11.985, 1.545],
      dizzy0: [13.63, 1.601],
      away0: [15.331, 1.541],
      thanks0: [16.972, 1.982]
    }
  },
  v12: {
    file: 'sound-v12.webm',
    at: {
      intro0: [0.096, 2.704],
      taunt0: [2.9, 1.514],
      taunt1: [4.514, 1.473],
      taunt2: [6.087, 1.587],
      special0: [7.775, 1.001],
      hurt0: [8.876, 1.04],
      hurt1: [10.016, 1.102],
      hurt2: [11.217, 1.489],
      rage0: [12.806, 1.491],
      dizzy0: [14.397, 1.415],
      away0: [15.912, 1.908],
      thanks0: [17.92, 2.217]
    }
  },
  v13: {
    file: 'sound-v13.webm',
    at: {
      intro0: [0.096, 2.658],
      taunt0: [2.854, 1.288],
      taunt1: [4.242, 1.808],
      taunt2: [6.15, 1.524],
      special0: [7.775, 1.286],
      hurt0: [9.16, 1.38],
      hurt1: [10.641, 1.445],
      hurt2: [12.186, 1.859],
      rage0: [14.145, 1.303],
      dizzy0: [15.548, 1.318],
      away0: [16.966, 2.01],
      thanks0: [19.076, 1.876]
    }
  },
  v14: {
    file: 'sound-v14.webm',
    at: {
      intro0: [0.096, 2.682],
      taunt0: [2.978, 1.448],
      taunt1: [4.625, 1.437],
      taunt2: [6.263, 1.589],
      taunt3: [8.051, 1.345],
      taunt4: [9.597, 1.429],
      special0: [11.225, 1.051],
      hurt0: [12.476, 0.815],
      hurt1: [13.491, 1.115],
      hurt2: [14.806, 1.01],
      rage0: [16.015, 1.248],
      dizzy0: [17.463, 1.012],
      away0: [18.675, 1.116],
      thanks0: [19.991, 2.117]
    }
  },
  t: {
    file: 'sound-t.webm',
    at: {
      i00: [0.096, 1.763],
      i10: [1.959, 1.981],
      i20: [4.039, 2.23],
      i30: [6.37, 2.088],
      i40: [8.557, 2.15],
      r00: [10.807, 1.636],
      r10: [12.543, 1.482],
      r20: [14.126, 1.452],
      r30: [15.678, 1.458],
      r40: [17.235, 1.794],
      g00: [19.13, 1.015],
      g10: [20.245, 1.415],
      g20: [21.76, 1.207],
      g30: [23.067, 1.055],
      g40: [24.222, 1.584],
      qp10: [25.906, 1.088],
      qp20: [27.094, 1.146],
      qp30: [28.339, 2.217],
      qp40: [30.656, 1.318],
      qp50: [32.074, 1.433],
      qm10: [33.607, 1.99],
      qm20: [35.697, 1.625],
      qm30: [37.422, 1.238],
      qm40: [38.76, 1.531],
      qg0: [40.391, 1.929],
      qh00: [42.42, 1.59],
      qh10: [44.109, 1.654],
      qh20: [45.864, 2.071],
      qc0: [48.034, 2.149],
      qw0: [50.284, 2.825]
    }
  },
  g: {
    file: 'sound-g.webm',
    at: {
      w0: [0.096, 0.14],
      w1: [0.336, 0.18],
      w2: [0.616, 0.24],
      w3: [0.956, 0.16],
      w4: [1.216, 0.17],
      sp0: [1.486, 0.37],
      sp1: [1.956, 0.378],
      sp2: [2.434, 0.36],
      sp3: [2.894, 0.361],
      mega: [3.355, 0.92],
      load: [4.375, 0.57],
      lock: [5.045, 0.07],
      five: [5.215, 0.25],
      step: [5.565, 0.62],
      rise: [6.285, 1.22],
      roll: [7.605, 1.47],
      flap: [9.175, 1.2],
      splashup: [10.475, 1.07],
      squeak: [11.645, 0.43],
      boomer: [12.175, 0.72],
      claps: [12.995, 1.972],
      party: [15.067, 4.02]
    }
  },
  x: {
    file: 'sound-x.webm',
    at: {
      hit0: [0.096, 1.325],
      hit1: [1.521, 0.984],
      hit2: [2.605, 0.594],
      hit3: [3.299, 0.726],
      hit4: [4.125, 0.997],
      hit5: [5.222, 1.061],
      hit6: [6.383, 0.967],
      hit7: [7.45, 0.918],
      streak0: [8.468, 0.797],
      streak1: [9.365, 0.882],
      streak2: [10.346, 1.281],
      streak3: [11.727, 1.053],
      streak4: [12.881, 0.912],
      streak5: [13.893, 0.884],
      idle0: [14.876, 1.672],
      idle1: [16.648, 1.101],
      idle2: [17.85, 1.489],
      idle3: [19.438, 1.434],
      idle4: [20.973, 1.317],
      idle5: [22.39, 1.277],
      idle6: [23.767, 1.241],
      idle7: [25.108, 1.31],
      idle8: [26.518, 1.72],
      idle9: [28.337, 0.89],
      clean40: [29.327, 1.57],
      clean00: [30.997, 1.644],
      clean30: [32.741, 1.436],
      clean10: [34.277, 1.565],
      mega0: [35.942, 0.713],
      mega1: [36.755, 0.936],
      hold0: [37.791, 2.053],
      pal0: [39.945, 1.468],
      pal1: [41.513, 1.18],
      pal2: [42.793, 1.904],
      duo0: [44.797, 1.49],
      five0: [46.388, 2.04],
      fivewin0: [48.528, 1.279],
      duowin0: [49.907, 1.942],
      warn0: [51.948, 1.527],
      warn1: [53.575, 1.302],
      fight0: [54.977, 1.695],
      party0: [56.772, 1.718],
      pal0_0: [58.591, 1.489],
      pal1_0: [60.18, 2.023],
      pal2_0: [62.303, 2.178],
      pal3_0: [64.582, 2.152],
      pal4_0: [66.834, 1.236],
      pal5_0: [68.17, 1.795],
      pal6_0: [70.065, 1.96],
      pal7_0: [72.125, 1.749],
      pal8_0: [73.975, 1.466],
      pal9_0: [75.54, 2.221],
      pal10_0: [77.861, 2.161],
      pal11_0: [80.122, 1.74],
      pal12_0: [81.962, 1.874],
      pal13_0: [83.936, 1.725]
    }
  },
  y: {
    file: 'sound-y.webm',
    at: {
      '0taunt0': [0.096, 1.159],
      '0taunt1': [1.355, 1.575],
      '0taunt2': [3.03, 1.126],
      '0hurt0': [4.256, 0.653],
      '0hurt1': [5.008, 1.422],
      '1taunt0': [6.53, 1.884],
      '1taunt1': [8.514, 1.969],
      '1taunt2': [10.583, 2.078],
      '1hurt0': [12.761, 1.662],
      '1hurt1': [14.523, 2.056],
      '2taunt0': [16.679, 1.614],
      '2taunt1': [18.394, 1.842],
      '2taunt2': [20.336, 1.969],
      '2hurt0': [22.404, 1.418],
      '2hurt1': [23.922, 1.155],
      '3taunt0': [25.177, 1.967],
      '3taunt1': [27.244, 1.248],
      '3taunt2': [28.593, 1.939],
      '3hurt0': [30.632, 1.289],
      '3hurt1': [32.021, 2.036],
      '4taunt0': [34.157, 1.137],
      '4taunt1': [35.395, 1.059],
      '4taunt2': [36.554, 0.851],
      '4hurt0': [37.505, 1.258],
      '4hurt1': [38.863, 0.617],
      '5taunt0': [39.58, 1.468],
      '5taunt1': [41.148, 1.76],
      '5taunt2': [43.008, 1.562],
      '5hurt0': [44.67, 1.359],
      '5hurt1': [46.13, 1.486],
      '6taunt0': [47.715, 1.722],
      '6taunt1': [49.538, 1.739],
      '6taunt2': [51.377, 1.289],
      '6hurt0': [52.766, 1.287],
      '6hurt1': [54.153, 1.688],
      '7taunt0': [55.942, 1.436],
      '7taunt1': [57.478, 1.701],
      '7taunt2': [59.279, 1.811],
      '7hurt0': [61.19, 1.22],
      '7hurt1': [62.51, 2.099],
      '8taunt0': [64.708, 1.33],
      '8taunt1': [66.139, 1.356],
      '8taunt2': [67.594, 1.076],
      '8hurt0': [68.77, 1.142],
      '8hurt1': [70.012, 1.409],
      '9taunt0': [71.521, 1.737],
      '9taunt1': [73.358, 2.159],
      '9taunt2': [75.616, 2.194],
      '9hurt0': [77.911, 1.479],
      '9hurt1': [79.49, 1.606],
      '10taunt0': [81.195, 2.512],
      '10taunt1': [83.808, 1.995],
      '10taunt2': [85.902, 1.968],
      '10hurt0': [87.97, 1.905],
      '10hurt1': [89.975, 1.958],
      '11taunt0': [92.033, 1.729],
      '11taunt1': [93.862, 1.683],
      '11taunt2': [95.645, 1.529],
      '11hurt0': [97.274, 1.489],
      '11hurt1': [98.864, 1.142],
      '12taunt0': [100.106, 2.567],
      '12taunt1': [102.772, 1.853],
      '12taunt2': [104.725, 1.336],
      '12hurt0': [106.161, 1.009],
      '12hurt1': [107.27, 1.589],
      '13taunt0': [108.959, 1.547],
      '13taunt1': [110.606, 1.537],
      '13taunt2': [112.243, 1.698],
      '13hurt0': [114.041, 1.748],
      '13hurt1': [115.889, 1.803]
    }
  }
};

export const LINES = {
  rex: {
    start: ["Toothbrushes ready? Let's battle!", "Tooth warriors, let's go!"],
    z4: ['Brush your top right teeth. Small, gentle circles!'],
    z0: ['Great job! Now your top left teeth!'],
    z3: ['Halfway there, little hero! Now the bottom right teeth!'],
    z1: ["Bottom left teeth now! You're doing awesome!"],
    z2: ['Last one! Brush your tongue! Finish it!'],
    hit: [
      'Nice hit!',
      'Boom! Scrub power!',
      'Take that!',
      'Direct hit!',
      'Right on target!',
      'Sparkle strike!',
      'Whoa, nice one!',
      'Smile power!'
    ],
    streak: [
      "You're on fire!",
      "You're unstoppable!",
      'Legendary combo!',
      'Nothing can stop you!',
      'Brushing like a pro!',
      'What a streak, hero!'
    ],
    idle: [
      "You've got this, hero!",
      'Keep brushing, champion!',
      'I believe in you!',
      'Every scrub counts!',
      'Your smile is getting brighter!',
      "You're a brushing superstar!",
      'Little hero, big effort!',
      "I'm so proud of you!",
      'Those teeth are sparkling already!',
      "Don't forget the back teeth!"
    ],
    candy: ['Candy coming! Tap it!', 'Look out! Zap that candy!'],
    bugs: ['Sugar bugs! Get them!', 'Here come the sugar bugs!'],
    wall: ["It's hiding! Smash that wall!"],
    wallwin: ['You smashed it! Awesome!'],
    star: ['Bonus time! Hit the star!'],
    starwin: ['Challenge won! Bonus coins!'],
    startry: ["Good try! You'll get the next one!"],
    power: ['Power bubble! Tap it, quick!'],
    p0: ['Triple shot!'],
    p1: ['Toothpaste cannon!'],
    p2: ['Rainbow beam!'],
    dizzy: ["It's dizzy! Tap, tap, tap!", 'You stopped it! Now tap as fast as you can!'],
    missed: ["That's okay! Keep on brushing!"],
    blast: ['Bubble blast is ready! Tap it!'],
    blastgo: ['Bubble blast!'],
    shield: ['Shield up!'],
    stop: ["Uh oh! Keep brushing! That's what loads the blasters!"],
    back: ['There you go! Blasters on!'],
    rage: ["It's getting mad! Keep brushing!", "You're winning! It's almost clean!"],
    ten: ['Ten seconds! Give it everything!'],
    brush: ['Giant toothbrush! Scrub it!'],
    win: ['You did it! You are a brushing hero!', 'Amazing! Look at that clean smile!'],
    away: ["It got away! We'll catch it next time."],
    peek: ['Where did it go? Tap it when it pops up!'],
    peekwin: ['Bonk! You found it!'],
    spwin: ['You did it! Great tapping!'],
    yay: ['Yay!', 'Woo hoo!'],
    rinse: ['Now swish, and spit!'],
    floss: ['Floss first! Pop the sugar bugs hiding between your teeth!'],
    floss2: ['Halfway through flossing! Now the back teeth!'],
    song: ['Get your toothbrush ready!'],
    s0: ['Caramel on the screen! Wipe it off!'],
    s1: ['Tentacles! Tap them away!'],
    s2: ['Fire swords! Tap to bounce them back!'],
    s3: ['Falling rocks! Tap to smash them!'],
    s4: ['Soda bubbles! Pop them all!'],
    s5: ['Giant cookie! Tap it to bits!'],
    s6: ["Which ghost is real? Tap the one that's laughing!"],
    s7: ['Crystals! Tap them all!'],
    s8: ['Sprinkle storm! Swipe them away!'],
    s9: ["Popcorn's popping! Tap it out of the air!"],
    s10: ['Syrup on your teeth! Wipe it off!'],
    s11: ['Sour stings! Tap each target, quick!'],
    s12: ['Bouncing marshmallows! Squish them!'],
    s13: ['Giant jawbreaker! Tap off every layer!'],
    s14: ['Brain freeze! Tap the ice off your teeth!'],
    n8: ['The Donut Dragon!'],
    n9: ['The Popcorn Crab!'],
    n10: ['The Syrup Snail!'],
    n11: ['The Sour Scorpion!'],
    n12: ['The Marshmallow Mammoth!'],
    n13: ['The Jawbreaker Bear!'],
    n14: ['The Slimy Sour Slushie!'],
    n0: ['The Sugar Bandit!'],
    n1: ['The Plaque Kraken!'],
    n2: ['The Cavity Knight!'],
    n3: ['The Tartar Titan!'],
    n4: ['The Fizz Serpent!'],
    n5: ['The Cookie Colossus!'],
    n6: ['The Gummy Ghost!'],
    n7: ['The Tartar Tyrant!']
  },
  v: [
    {
      intro: ['I am the Sugar Bandit King! Your teeth are my candy store!'],
      taunt: ['Sticky, sticky, sticky!', 'You missed a spot!', "Is that all you've got?"],
      special: ['Caramel splash!'],
      hurt: ['Ow! My crown!', 'Hey! That tickles!', 'Ouch!'],
      rage: ["Now I'm really sour!"],
      dizzy: ['Ooh, I see lollipops!'],
      away: ['Ha ha! See you after dessert!'],
      thanks: ['Wow, I feel minty! Thank you!']
    },
    {
      intro: ['I am the Plaque Kraken! I love a dirty mouth!'],
      taunt: ['Eight arms, and no toothbrush!', 'Squish, squash, squish!', "You can't reach me back here!"],
      special: ['Tentacles, attack!'],
      hurt: ['Ow! My tentacle!', 'Blub! Bubbles!', 'Ouch! Too clean!'],
      rage: ["Grr! Now I'm all tangled up!"],
      dizzy: ['Blub, blub, blub.'],
      away: ['Ha ha! Back to the deep!'],
      thanks: ['So clean! Eight arms for a hug!']
    },
    {
      intro: ['I am the Cavity Knight! I dig holes in teeth!'],
      taunt: ['My armor is too strong!', 'Is that a toothbrush, or a feather?', 'You shall not scrub!'],
      special: ['Fire swords, fly!'],
      hurt: ['Ow! My helmet!', 'My shiny armor!', 'Ouch! Right in the visor!'],
      rage: ['You made me mad, little hero!'],
      dizzy: ['My helmet is spinning!'],
      away: ['Ha ha! I ride again tomorrow!'],
      thanks: ['My armor shines! I will guard your smile!']
    },
    {
      intro: ['I am the Tartar Titan! I am hard as rock!'],
      taunt: ['Titan smash!', 'Rocks do not brush!', 'Too small! Too slow!'],
      special: ['Rock storm!'],
      hurt: ['Ow! My rocks!', 'Titan crack!', 'Ouch! Not the nose!'],
      rage: ['Titan angry!'],
      dizzy: ['Titan sleepy.'],
      away: ['Ha ha! Titan stomp home!'],
      thanks: ['Titan clean! Titan happy!']
    },
    {
      intro: ['I am the Fizz Serpent! Sssoda for everyone!'],
      taunt: ['Sssugar isss sssweet!', 'Fizz, fizz, pop!', 'Slippery, am I not?'],
      special: ['Soda ssstorm!'],
      hurt: ['Ow! My cans!', "Hisss! That's minty!", 'Ouch! My tongue!'],
      rage: ['You shook me up!'],
      dizzy: ["I'm all fizzy."],
      away: ['Ha ha! Ssso long!'],
      thanks: ['Water isss better! Thank you!']
    },
    {
      intro: ['I am the Cookie Colossus! Crumbs for every tooth!'],
      taunt: ['Crumbs! Crumbs everywhere!', 'Chocolate chip attack!', 'I never crumble!'],
      special: ['Here comes a big one!'],
      hurt: ['Ow! My chips!', 'Crunch! Hey!', "Ouch! I'm crumbling!"],
      rage: ["That's how the cookie grumbles!"],
      dizzy: ['I need some milk.'],
      away: ["Ha ha! You can't catch the cookie!"],
      thanks: ['Fresh and minty! Best cookie ever!']
    },
    {
      intro: ['Boo! I am the Gummy Ghost! I stick to everything!'],
      taunt: ['Ooooh! Sticky and spooky!', 'Now you see me!', 'Wiggle, wobble, boo!'],
      special: ['Which one is me?'],
      hurt: ['Ow! That went right through me!', 'Eek! Bubbles!', 'Ouch! Wobble, wobble!'],
      rage: ['You scared the ghost!'],
      dizzy: ['I feel like jelly.'],
      away: ['Ha ha! Boo! Bye bye!'],
      thanks: ['All clean! No more boo!']
    },
    {
      intro: ['I am the Tartar Tyrant! Bow down to the king of yuck!'],
      taunt: ['My claws are full of plaque!', 'I rule this mouth!', 'Brush all you want! Ha!'],
      special: ['Crystals, protect me!'],
      hurt: ['Ow! My crystals!', 'How dare you!', 'Ouch! My claws!'],
      rage: ['Nobody scrubs the king!'],
      dizzy: ['The king needs a nap.'],
      away: ['Ha ha! The king escapes!'],
      thanks: ["I'm a clean king now! Thank you, hero!"]
    },
    {
      intro: ['I am the Donut Dragon! Sprinkles for every tooth!'],
      taunt: ['Glaze and blaze!', 'My wings are made of wafer!', "You can't catch me!"],
      special: ['Sprinkle storm!'],
      hurt: ['Ow! My icing!', 'Hey! Not my horns!', 'Ouch! My sprinkles!'],
      rage: ['Now you made me hot!'],
      dizzy: ["I'm going round and round."],
      away: ['Ha ha! Fly, fly, bye bye!'],
      thanks: ['Fresh as mint! Thank you, hero!']
    },
    {
      intro: ['I am the Popcorn Crab! Pop, pop, pinch!'],
      taunt: ['Snip, snap, snack!', 'Extra butter!', 'I walk sideways around you!'],
      special: ['Popcorn party!'],
      hurt: ['Ow! My bucket!', 'Ouch! My claw!', 'Hey! That pops!'],
      rage: ["I'm popping mad!"],
      dizzy: ['Which way is sideways?'],
      away: ['Ha ha! Scuttle, scuttle!'],
      thanks: ['Squeaky clean claws! High five!']
    },
    {
      intro: ['I am the Syrup Snail. I am slow, but very sticky.'],
      taunt: ["No hurry. I'll wait.", 'Drip, drip, drip.', 'I leave a trail on every tooth.'],
      special: ['Syrup slide!'],
      hurt: ['Ow! My shell!', 'Oh my! Bubbles!', 'Ouch. Slow down!'],
      rage: ["Now I'm a fast snail!"],
      dizzy: ['The world is a spiral.'],
      away: ['Ha ha. I got away. Slowly.'],
      thanks: ['My shell shines! Thank you, dear.']
    },
    {
      intro: ['I am the Sour Scorpion! Pucker up!'],
      taunt: ['Sour power!', 'Sting, sting, zing!', 'I make faces squish!'],
      special: ['Lemon sting!'],
      hurt: ['Ow! My tail!', 'Yikes! Too sweet!', 'Ouch! My crust!'],
      rage: ["Now I'm super sour!"],
      dizzy: ['I see lemons everywhere.'],
      away: ['Ha ha! Stay sour!'],
      thanks: ['I feel so sweet now! Thank you!']
    },
    {
      intro: ['I am the Marshmallow Mammoth! Squish goes the floor!'],
      taunt: ['Stomp, stomp, squish!', 'I am big and puffy!', 'Your brush just tickles!'],
      special: ['Squishy stomp!'],
      hurt: ['Ow! My trunk!', 'Ouch! My fluff!', 'Hey! My candy tusks!'],
      rage: ['You toasted my temper!'],
      dizzy: ['I need a soft nap.'],
      away: ['Ha ha! Mammoth bounces home!'],
      thanks: ['So fluffy! So fresh! Mammoth hug!']
    },
    {
      intro: ['I am the Jawbreaker Bear! Too tough to chew!'],
      taunt: ['Watch me rumble!', 'I have a hundred layers!', 'Nothing cracks me!'],
      special: ['Here I roll!'],
      hurt: ['Ow! My rings!', 'Ouch! You cracked me!', 'Grr! My nose!'],
      rage: ['You poked the bear!'],
      dizzy: ['Too much rolling.'],
      away: ['Ha ha! The bear rolls away!'],
      thanks: ['All my colors shine! Bear hug!']
    },
    {
      intro: ['I am the Slimy Sour Slushie! Slurp, slurp, splat!'],
      taunt: ['One sip, and your teeth will shiver!', 'Sour, slimy, and super cold!', 'Drip, drop! I slime every tooth!', "Chill out! You can't scrub me!", 'My straw is aimed at your molars!'],
      special: ['Brain freeze blast!'],
      hurt: ['Ow! My straw!', 'Eek! You are melting me!', 'Hey! Mind my lemon!'],
      rage: ["Now I'm frozen with fury!"],
      dizzy: ["I'm all slush and mush."],
      away: ['Ha ha! Slurp you later!'],
      thanks: ['Fresh and cool, and not sour at all! Thank you!']
    }
  ],
  t: {
    i0: ["I'm Frosty! I freeze villains!"],
    i1: ["I'm Minty! I make a mint tornado!"],
    i2: ["I'm the Captain! Everybody fires together!"],
    i3: ["I'm Zippy! I launch toothbrush rockets!"],
    i4: ["I'm Loopy! I tie them up with floss!"],
    r0: ['Frosty is ready! Tap me!'],
    r1: ['Minty is ready! Tap me!'],
    r2: ['Captain is ready! Tap me!'],
    r3: ['Zippy is ready! Tap me!'],
    r4: ['Loopy is ready! Tap me!'],
    g0: ['Freeze! So chilly!'],
    g1: ['Mint tornado! Whee!'],
    g2: ['All together! Fire!'],
    g3: ['Rockets away!'],
    g4: ['Floss lasso! Gotcha!'],
    qp1: ["Wow! We're under the sea!"],
    qp2: ["Look! We're up in space!"],
    qp3: ['So chilly! We are up in the snowy mountains!'],
    qp4: ["Wow! We're deep in the jungle!"],
    qp5: ['Look! A castle made of candy!'],
    qm1: ['Quiet, now. This villain is very sleepy.'],
    qm2: ['Uh oh. Somebody woke up grumpy!'],
    qm3: ['This one has the giggles!'],
    qm4: ['Watch out! This one is sneaky!'],
    qg: ["Whoa! A golden villain! That's super rare!"],
    qh0: ['Look! The Tooth Fairy is here to help!'],
    qh1: ["It's Wally the Whale! Splash time!"],
    qh2: ["It's Comet the unicorn! Go, Comet!"],
    qc: ['Golden bonus! You won extra coins!'],
    qw: ['Your tooth warriors have powers! Tap one when it glows!']
  },
  x: {
    hit: [
      'Splash! Right on the nose!',
      'Bubbles everywhere!',
      'Bullseye!',
      'What a shot!',
      'That one tickled!',
      'Squeaky clean hit!',
      'Pow! Minty fresh!',
      'Good aim, hero!'
    ],
    streak: [
      'Look at you go!',
      'Super scrubber!',
      'The bubbles never stop!',
      'You are a tooth hero!',
      'Wow, wow, wow!',
      'Turbo brushing!'
    ],
    idle: [
      'Little circles, nice and gentle!',
      'Tickle those gums!',
      'Up and down, round and round!',
      'Reach the ones way in the back!',
      'I can almost see it shining!',
      'Your teeth say thank you!',
      'Brush the inside too!',
      "Don't stop now, you're winning!",
      'Your warriors love those bubbles!',
      null
    ],
    clean4: ['Look! That corner is shiny now!'],
    clean0: ['Another part is sparkling clean!'],
    clean3: ['Wow! Half the villain is clean!'],
    clean1: ['Just the face is left! Scrub it!'],
    mega: ['Mega bubble!', 'That was a big one!'],
    hold: ['Hold your finger down to load a mega bubble!'],
    pal: ["Look who's back! An old friend!", 'A friend is here to help!', "Remember this one? Now it's on our team!"],
    duo: ['Two heroes! One on each side!'],
    five: ['High five time! Both of you, tap a hand!'],
    fivewin: ['High five! Team power!'],
    duowin: ['You both did it! Two brushing heroes!'],
    warn: ['Uh oh. Something big is coming.', 'Do you hear that? Get ready!'],
    fight: ['Tooth warriors, ready! Aim! Brush!'],
    party: ['Party time! Everybody dance!'],
    pal0_: ["I'm sweet and clean now! Take this!"],
    pal1_: ['Eight arms, all helping you!'],
    pal2_: ['My shield is yours, little hero!'],
    pal3_: ['Titan help! Titan smash plaque!'],
    pal4_: ['Ssso happy to help!'],
    pal5_: ['Cookie power, on your side!'],
    pal6_: ["Boo! I'm a friendly ghost now!"],
    pal7_: ['The clean king fights for you!'],
    pal8_: ['Dragon friend, coming in!'],
    pal9_: ["Snip, snap, I'm on your team!"],
    pal10_: ["I'm here. I hurried, for you."],
    pal11_: ["Sweet sting! I'm with you now!"],
    pal12_: ['Mammoth hug! Then mammoth bonk!'],
    pal13_: ['Bear on your team! Here I roll!']
  },
  y: {
    '0taunt': ['Candy crown, coming down!', 'Finders keepers, that tooth is mine!', "You'll never take my candy!"],
    '0hurt': [null, 'My swirl! My beautiful swirl!'],
    '1taunt': ['Ink, stink, and plaque!', 'My arms are everywhere!', 'Come closer. I like hugs.'],
    '1hurt': ['Blub! Not the bubbles!', 'My arm! No, the other one!'],
    '2taunt': ['On guard, tiny tooth!', 'I polish my armor with sugar!', 'Forward! Clank, clank, clank!'],
    '2hurt': ['A bubble, in my boot!', 'Clank! That hurt!'],
    '3taunt': ['Titan big! Tooth small!', 'Titan eat brush!', null],
    '3hurt': [null, 'Hey! Titan just built that!'],
    '4taunt': ['Bubblesss are my friendsss!', 'Drink up, little teeth!', null],
    '4hurt': ["My fizz! It's going flat!", null],
    '5taunt': ["One bite won't hurt!", "I'm the toughest cookie here!", 'Dunk, dunk, dunk!'],
    '5hurt': ['Not my best side!', null],
    '6taunt': ["I'm behind you! Just kidding!", 'Stretchy, stretchy, stick!', 'Knock knock! Boo!'],
    '6hurt': ["Eek! I'm melting!", 'That tickled my insides!'],
    '7taunt': ['Kneel before my crown!', null, 'My castle is made of tartar!'],
    '7hurt': ['My royal nose!', 'Guards! Guards! Oh, I have none.'],
    '8taunt': ['Roar! Did I scare you?', 'Hot glaze, coming through!', 'Dragons never brush!'],
    '8hurt': ['My frosting is slipping!', "Yow! That's cold mint!"],
    '9taunt': [null, 'Kernels between every tooth!', 'Butter fingers? Butter claws!'],
    '9hurt': ['Watch the popcorn!', "Pinch me, I'm soaked!"],
    '10taunt': ['Slow and sticky wins the race.', 'Stay a while. Get stuck.', 'I have all day, dear.'],
    '10hurt': ['Oh dear, my butter!', "That's a bit too fresh."],
    '11taunt': ['Lemon face! Lemon face!', "I bet you can't smile now!", 'Zip, zap, sour snap!'],
    '11hurt': ['My sugar is washing off!', "Ooh! That's zingy!"],
    '12taunt': ['I float like a cloud, and squish like one too!', 'Toasty, toasty, toasty!', 'Make way for the puff!'],
    '12hurt': ["I'm all soggy!", "That's cold on my toes!"],
    '13taunt': ['Round and round I go!', null, 'The bear is not done yet!'],
    '13hurt': ['Hey, that was my best color!', 'Growl! Bubbles up my nose!']
  }
};

export const VILLAINS = [
  {
    name: 'Sugar Bandit',
    friend: 'Minty Sugar Buddy',
    trophy: 'Golden Candy Crown',
    pic: 'villain-sugar-bandit.webp',
    sky: ['#b8560c', '#d06d16', '#ffd27a'],
    wob: 5,
    id: 'sugar_bandit'
  },
  {
    name: 'Plaque Kraken',
    friend: 'Bubble Kraken',
    trophy: 'Pearly Goblet',
    pic: 'villain-plaque-kraken.webp',
    sky: ['#0c5a58', '#10716b', '#7df0c0'],
    wob: 17,
    id: 'plaque_kraken'
  },
  {
    name: 'Cavity Knight',
    friend: 'Enamel Paladin',
    trophy: 'Enamel Shield Crest',
    pic: 'villain-cavity-knight.webp',
    sky: ['#7d1a14', '#99271a', '#ffa25e'],
    wob: 4,
    id: 'cavity_knight'
  },
  {
    name: 'Tartar Titan',
    friend: 'Gemstone Golem',
    trophy: 'Crystal Prism',
    pic: 'villain-tartar-titan.webp',
    sky: ['#12507a', '#1b6796', '#ffd98a'],
    wob: 5,
    id: 'tartar_titan'
  },
  {
    name: 'Fizz Serpent',
    friend: 'Spring Serpent',
    trophy: 'Spring Crown',
    pic: 'villain-fizz-serpent.webp',
    sky: ['#115a99', '#176fb8', '#a5e6ff'],
    wob: 11,
    id: 'fizz_serpent'
  },
  {
    name: 'Cookie Colossus',
    friend: 'Gingerbread Giant',
    trophy: 'Golden Crumb Crest',
    pic: 'villain-cookie-colossus.webp',
    sky: ['#8a4a08', '#a65d10', '#ffd27a'],
    wob: 4,
    id: 'cookie_colossus'
  },
  {
    name: 'Gummy Ghost',
    friend: 'Marshmallow Spirit',
    trophy: 'Mint Lantern',
    pic: 'villain-gummy-ghost.webp',
    sky: ['#0b5a73', '#107089', '#a0f6ff'],
    wob: 17,
    id: 'gummy_ghost'
  },
  {
    name: 'Tartar Tyrant',
    friend: 'Pearl Paladin',
    trophy: 'Pearl Crown',
    pic: 'villain-tartar-tyrant.webp',
    sky: ['#91480a', '#ac5a10', '#ffd98a'],
    wob: 5,
    id: 'tartar_tyrant'
  },
  {
    name: 'Donut Dragon',
    friend: 'Minty Donut Pal',
    trophy: 'Frosted Ring',
    pic: 'villain-donut-dragon.webp',
    sky: ['#0f5a63', '#16737c', '#ffd98a'],
    wob: 6,
    id: 'donut_dragon'
  },
  {
    name: 'Popcorn Crab',
    friend: 'Happy Popcorn Pincher',
    trophy: 'Golden Kernel',
    pic: 'villain-popcorn-crab.webp',
    sky: ['#8d1f14', '#a83420', '#ffd873'],
    wob: 5,
    id: 'popcorn_crab'
  },
  {
    name: 'Syrup Snail',
    friend: 'Speedy Clean Snail',
    trophy: 'Shiny Shell',
    pic: 'villain-syrup-snail.webp',
    sky: ['#1d5a22', '#2a7030', '#ffd27a'],
    wob: 6,
    id: 'syrup_snail'
  },
  {
    name: 'Sour Scorpion',
    friend: 'Sweet Lemon Scuttler',
    trophy: 'Lemon Star',
    pic: 'villain-sour-scorpion.webp',
    sky: ['#1b4a78', '#255f96', '#e6ff7a'],
    wob: 6,
    id: 'sour_scorpion'
  },
  {
    name: 'Marshmallow Mammoth',
    friend: 'Fluffy Fresh Mammoth',
    trophy: 'Candy Cane Tusk',
    pic: 'villain-marshmallow-mammoth.webp',
    sky: ['#10608f', '#1a7ab0', '#ffd9ea'],
    wob: 5,
    id: 'marshmallow_mammoth'
  },
  {
    name: 'Jawbreaker Bear',
    friend: 'Rainbow Cuddle Bear',
    trophy: 'Rainbow Medal',
    pic: 'villain-jawbreaker-bear.webp',
    sky: ['#1c3a9a', '#294db8', '#8ff3ff'],
    wob: 4,
    id: 'jawbreaker_bear'
  },
  {
    name: 'Slimy Sour Slushie',
    friend: 'Minty Chill Buddy',
    trophy: 'Frosty Cup',
    pic: 'villain-slimy-sour-slushie.webp',
    sky: ['#15527f', '#1c6a9c', '#d9ff5c'],
    wob: 7,
    id: 'slimy_sour_slushie'
  }
];

export const CANDY_PICTURES = ['candy-0.svg', 'candy-1.svg', 'candy-2.svg', 'candy-3.svg', 'candy-4.svg'];
export const HELPER_PICTURES = ['helper-0.svg', 'helper-1.svg', 'helper-2.svg'];

// How often attacks come, how much they do and how soon powers fire on their own.
export const BATTLE_LEVELS = {
  easy: { gap: 1.45, help: 0.6, fall: 0.75, toss: 1, bug: 2, load: 1.4, auto: 5 },
  medium: { gap: 1, help: 1, fall: 1, toss: 2, bug: 3, load: 1, auto: 9 },
  hard: { gap: 0.7, help: 1.7, fall: 1.25, toss: 3, bug: 4, load: 0.85, auto: 14 }
};

export const WARRIOR_NAMES = ['Frosty', 'Minty', 'Captain', 'Zippy', 'Loopy'];
export const WARRIOR_POWERS = ['Freeze!', 'Mint tornado!', 'All together!', 'Toothbrush rockets!', 'Floss lasso!'];
export const WARRIOR_COLORS = ['#5fbaff', '#54e98a', '#ffc83d', '#ff8a7a', '#c98bff'];

export const PLACES = [
  null,
  {
    n: 'Under the sea!',
    sky: ['#0a4f86', '#0f6aa6', '#8fe6ff'],
    back: '#b98a4e',
    front: '#e6bf7c',
    hi: 'rgba(255, 244, 210, .6)',
    edge: '#4a3013'
  },
  {
    n: 'Up in space!',
    sky: ['#1a1450', '#2b2072', '#b79bff'],
    back: '#7d76a8',
    front: '#aba5cc',
    hi: 'rgba(90, 82, 140, .55)',
    edge: '#1d1740'
  },
  {
    n: 'Snowy mountains!',
    sky: ['#2f6fb0', '#3d82c4', '#d9f2ff'],
    back: '#a9cde8',
    front: '#d3e8f7',
    hi: 'rgba(255, 255, 255, .95)',
    edge: '#1f4568'
  },
  {
    n: 'In the jungle!',
    sky: ['#0d5140', '#12664f', '#c8ff9a'],
    back: '#2c6b2c',
    front: '#4b9a3c',
    hi: 'rgba(190, 240, 120, .55)',
    edge: '#123312'
  },
  {
    n: 'Candy castle!',
    sky: ['#6b2c86', '#8038a0', '#ffc4ee'],
    back: '#6a3d22',
    front: '#8f5630',
    hi: 'rgba(255, 214, 170, .5)',
    edge: '#331a0c'
  }
];

export const HELPER_NAMES = ['The Tooth Fairy!', 'Wally the Whale!', 'Comet the unicorn!'];

export const HERO_COLORS = ['#ffd76a', '#8fd0ff'];
// Villains that can come back as friends, and how each villain makes its entrance.
export const FRIEND_VILLAINS = [0, 3, 5, 6, 8, 12, 10];
export const ENTRANCES = [0, 1, 4, 4, 1, 2, 1, 4, 3, 4, 5, 4, 4, 2, 1];

// Where the eyes and mouth sit on each villain picture, so it can blink and talk.
export const FACES = [
  {
    l: '#d3201f',
    a: [0, 0.3],
    t: 3,
    s: [
      [157, 144, 15, 15, 209, 144, 16, 15, 184],
      [150, 145, 14, 14, 203, 145, 16, 14, 188],
      [150, 153, 16, 9, 211, 152, 18, 9, 191],
      [184, 141, 15, 16, 236, 139, 15, 16, 184]
    ]
  },
  {
    l: '#2f7a33',
    a: [10, 0.16],
    s: [
      [139, 157, 20, 24, 221, 158, 27, 24, 215],
      [150, 159, 21, 22, 232, 157, 22, 22, 214],
      [153, 181, 23, 12, 235, 181, 22, 12, 225],
      [162, 142, 19, 23, 238, 142, 21, 23, 200]
    ]
  },
  {
    l: '#e3bd97',
    a: [4, 0.26],
    s: [
      [197, 123, 11, 12, 239, 122, 15, 12, 156],
      [190, 121, 11, 11, 232, 121, 13, 11, 158],
      [181, 130, 13, 9, 226, 131, 16, 8, 169],
      [188, 120, 10, 11, 232, 119, 12, 11, 152]
    ]
  },
  {
    l: '#1f5fc0',
    a: [24, 0.25],
    t: 0,
    s: [
      [139, 197, 16, 17, 209, 196, 21, 17, 242],
      [140, 170, 15, 18, 202, 170, 19, 18, 226],
      [145, 189, 21, 9, 229, 186, 23, 9, 234],
      [152, 172, 16, 15, 224, 171, 18, 16, 225]
    ]
  },
  {
    l: '#0f66c2',
    a: [6, 0.26],
    t: 4,
    s: [
      [139, 126, 13, 14, 204, 126, 23, 16, 187],
      [146, 136, 11, 12, 204, 137, 17, 13, 190],
      [142, 139, 13, 10, 201, 139, 21, 10, 197],
      [136, 127, 13, 15, 201, 127, 17, 16, 181]
    ]
  },
  {
    l: '#b07a3d',
    a: [18, 0.27],
    s: [
      [136, 143, 21, 21, 216, 143, 24, 22, 203],
      [136, 154, 19, 17, 212, 154, 21, 17, 216],
      [147, 181, 23, 10, 228, 181, 23, 11, 228],
      [150, 132, 16, 20, 224, 133, 20, 20, 187]
    ]
  },
  {
    l: '#17a090',
    a: [22, 0.27],
    s: [
      [139, 147, 20, 25, 231, 148, 23, 25, 212],
      [156, 162, 20, 22, 239, 162, 20, 22, 231],
      [152, 181, 24, 13, 242, 181, 24, 13, 231],
      [161, 139, 22, 29, 246, 140, 26, 29, 212]
    ]
  },
  {
    l: '#a5582c',
    a: [12, 0.22],
    t: 3,
    s: [
      [119, 155, 16, 20, 198, 156, 30, 20, 203],
      [132, 145, 17, 17, 200, 147, 24, 18, 203],
      [128, 148, 17, 9, 196, 148, 23, 10, 197],
      [136, 138, 14, 17, 203, 142, 20, 18, 197]
    ]
  },
  {
    l: '#d0953a',
    a: [18, 0.2],
    s: [
      [98, 107, 11, 13, 166, 106, 17, 14, 150],
      [103, 98, 9, 14, 160, 98, 16, 15, 152],
      [109, 122, 12, 6, 167, 121, 17, 5, 166],
      [131, 101, 9, 13, 191, 101, 14, 14, 150]
    ]
  },
  {
    l: '#e8601c',
    a: [20, 0.22],
    t: 3,
    s: [
      [165, 251, 16, 18, 226, 251, 17, 18, 297],
      [165, 226, 20, 20, 231, 226, 19, 20, 282],
      [166, 236, 19, 15, 231, 236, 19, 15, 287],
      [155, 207, 20, 24, 226, 206, 23, 25, 275]
    ]
  },
  {
    l: '#b07534',
    a: [0, 0.3],
    t: 16,
    s: [
      [167, 154, 12, 14, 209, 155, 16, 14, 187],
      [156, 154, 14, 15, 207, 150, 18, 18, 190],
      [154, 155, 15, 11, 208, 154, 19, 11, 191],
      [174, 151, 11, 12, 220, 154, 13, 13, 190]
    ]
  },
  {
    l: '#e8cb3e',
    a: [16, 0.18],
    t: 8,
    s: [
      [126, 139, 7, 15, 181, 143, 18, 17, 185],
      [126, 137, 10, 13, 173, 142, 20, 14, 189],
      [136, 147, 13, 9, 197, 150, 20, 9, 203],
      [140, 154, 16, 22, 204, 156, 21, 21, 203]
    ]
  },
  {
    l: '#dcdcdf',
    a: [16, 0.2],
    s: [
      [121, 117, 12, 16, 191, 121, 19, 16, 219],
      [129, 129, 11, 12, 190, 127, 19, 14, 212],
      [133, 147, 12, 8, 193, 146, 18, 8, 234],
      [152, 111, 12, 17, 211, 111, 16, 18, 212]
    ]
  },
  {
    l: '#1f2f78',
    a: [0, 0.3],
    s: [
      [224, 89, 14, 14, 271, 91, 10, 14, 134],
      [203, 93, 16, 12, 256, 93, 12, 12, 141],
      [199, 111, 18, 7, 259, 111, 14, 7, 159],
      [174, 89, 12, 12, 231, 90, 11, 13, 131]
    ]
  },
  {
    l: '#1f7fd6',
    a: [8, 0.2],
    s: [
      [172, 239, 12, 14, 226, 239, 12, 14, 292],
      [172, 223, 17, 17, 230, 223, 17, 17, 284],
      [168, 226, 18, 10, 228, 226, 18, 10, 276],
      [203, 230, 17, 19, 248, 230, 17, 19, 278]
    ]
  }
];
