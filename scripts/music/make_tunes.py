"""Writes the battle music of the shop: public/assets/music/<item>.webm, one tune for each music item.

    python3 scripts/music/make_tunes.py            all of them
    python3 scripts/music/make_tunes.py banjo_hop  only this one

Every tune is our own, so nobody has to be asked or paid. Nothing rings: no bells and no chimes.
Each one is 16 bars and goes round without a gap: the file has a bit more at both ends (LEAD), so a player that
cuts the ends differently still finds a clean round. src/data/battleTunes.js says how long a round is.
Needs numpy and ffmpeg.
"""

import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 48_000
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "assets" / "music"
TABLE = ROOT / "src" / "data" / "battleTunes.js"
LEAD = 0.25
STEPS = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
rng = np.random.default_rng(7)


def hz(name):
    """g4, f#3 or eb5."""
    step = STEPS[name[0]] + name.count("#") - name[1:].count("b")
    return 440 * 2 ** ((step + 12 * (int(name[-1]) + 1) - 69) / 12)


def seconds(length):
    return np.arange(int(length * RATE)) / RATE


def shape(sound, start=0.005, end=0.03):
    """Starts and ends at nothing, or it would click."""
    n = len(sound)
    a, b = min(n // 2, int(start * RATE)), min(n // 2, int(end * RATE))
    sound[:a] *= np.linspace(0, 1, a)
    sound[n - b :] *= np.linspace(1, 0, b)
    return sound


def tone(freq, length, partials, vibrato=0.0):
    """Partials that would be too high to hear are left out."""
    t = seconds(length)
    phase = 2 * np.pi * freq * t
    if vibrato:
        phase = phase + vibrato * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t / 0.25)
    out = np.zeros(len(t))
    for n, loud in partials:
        if freq * n < 9000:
            out += loud * np.sin(n * phase)
    return out


def smooth(sound, low):
    """Takes away what is above [low] Hz."""
    spectrum = np.fft.rfft(sound)
    f = np.fft.rfftfreq(len(sound), 1 / RATE)
    return np.fft.irfft(spectrum / (1 + (f / low) ** 4), len(sound))


def rough(length, low, high):
    """Noise between two pitches."""
    n = int(length * RATE)
    spectrum = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / RATE)
    spectrum *= np.exp(-((f / high) ** 4)) * (1 - np.exp(-((f / low) ** 4)))
    out = np.fft.irfft(spectrum, n)
    return out / (np.abs(out).max() + 1e-9)


# The instruments: (pitch, seconds) -> sound


def string(freq, length, bright=0.5, fade=0.996):
    """A plucked string (Karplus-Strong)."""
    length = max(length, 0.25)
    n = 96
    rounds = int(freq * length) + 2
    ring = smooth_ring(rng.uniform(-1, 1, n), bright)
    out = np.empty((rounds, n))
    for i in range(rounds):
        out[i] = ring
        ring = fade * (0.5 * ring + 0.25 * np.roll(ring, 1) + 0.25 * np.roll(ring, -1)) if i % 2 else fade * ring
    out = out.ravel()
    at = seconds(length) * freq * n
    return shape(np.interp(at, np.arange(len(out)), out), 0.002, 0.06)


def smooth_ring(ring, bright):
    f = np.fft.rfft(ring)
    f[0] = 0
    f *= np.exp(-np.arange(len(f)) / (4 + 20 * bright))
    ring = np.fft.irfft(f, len(ring))
    return ring / np.abs(ring).max()


def ukulele(freq, length):
    return 0.8 * string(freq, max(length, 0.5), 0.35, 0.992)


def banjo(freq, length):
    return 0.8 * string(freq, max(length, 0.35), 0.8, 0.985)


def harp(freq, length):
    return 0.8 * string(freq, max(length, 0.9), 0.15, 0.996)


def wood(freq, length):
    """Struck wood, short and dry."""
    t = seconds(0.32)
    out = np.sin(2 * np.pi * freq * t) * np.exp(-t * 13) + 0.25 * np.sin(2 * np.pi * freq * 3.9 * t) * np.exp(-t * 60)
    return shape(out, 0.003)


def flute(freq, length):
    out = tone(freq, length, [(1, 0.8), (2, 0.22), (3, 0.06)], vibrato=0.12)
    return shape(out + 0.02 * rough(length, 1500, 5000)[: len(out)], 0.045, 0.07)


def accordion(freq, length):
    partials = [(n, 0.42 / n**0.9) for n in range(1, 11)]
    return shape(tone(freq * 1.003, length, partials) + tone(freq * 0.997, length, partials), 0.03, 0.05)


def organ(freq, length):
    t = seconds(length)
    return shape(tone(freq, length, [(1, 0.6), (2, 0.35), (3, 0.2), (4, 0.12)]) * (1 + 0.12 * np.sin(2 * np.pi * 6 * t)), 0.015, 0.05)


def horn(freq, length):
    """Brass gets brighter as it gets louder."""
    t = seconds(length)
    swell = np.minimum(1, t / 0.06) * (0.75 + 0.25 * np.exp(-t * 4))
    out = np.zeros(len(t))
    for n in range(1, 13):
        if freq * n < 8000:
            out += np.sin(2 * np.pi * freq * n * t) * 0.55 / n**0.7 * swell ** (1 + n * 0.35) * np.exp(-n * 0.12)
    return shape(out, 0.02, 0.05)


def tuba(freq, length):
    return shape(tone(freq, length, [(1, 0.8), (2, 0.5), (3, 0.28), (4, 0.14), (5, 0.07)]) * np.exp(-seconds(length) * 1.5), 0.02, 0.05)


def bass(freq, length):
    t = seconds(length)
    return shape(tone(freq, length, [(1, 0.9), (2, 0.4), (3, 0.18), (4, 0.08)]) * np.exp(-t * 3), 0.006, 0.04)


def square(freq, length):
    t = seconds(length)
    return shape(tone(freq, length, [(n, 0.5 / n) for n in range(1, 16, 2)]) * np.exp(-t * 3), 0.004, 0.03)


def synth(freq, length):
    partials = [(n, 0.4 / n) for n in range(1, 9)]
    out = tone(freq * 1.004, length, partials) + tone(freq * 0.996, length, partials)
    return shape(out * np.exp(-seconds(length) * 1.2), 0.012, 0.08)


def pad(freq, length):
    return shape(tone(freq * 1.003, length, [(1, 0.5), (2, 0.2), (3, 0.08)]) + tone(freq * 0.997, length, [(1, 0.5), (2, 0.2)]), 0.2, 0.25)


# The drums


def drum(high, low, length, fade):
    t = seconds(length)
    pitch = low + (high - low) * np.exp(-t * 35)
    return shape(np.sin(2 * np.pi * np.cumsum(pitch) / RATE) * np.exp(-t * fade), 0.002)


DRUMS = {
    "k": lambda: drum(140, 48, 0.28, 13),
    "S": lambda: drum(110, 38, 0.6, 7) + 0.25 * rough(0.6, 60, 400) * np.exp(-seconds(0.6) * 14),  # a big foot
    "s": lambda: shape(0.5 * rough(0.18, 900, 6000) * np.exp(-seconds(0.18) * 24) + 0.4 * drum(230, 170, 0.18, 24), 0.002),
    "r": lambda: shape(0.28 * rough(0.09, 1200, 6500) * np.exp(-seconds(0.09) * 40), 0.002),  # a light tap
    "c": lambda: shape(0.6 * rough(0.16, 700, 3500) * np.exp(-seconds(0.16) * 28), 0.004),  # hands
    "h": lambda: shape(0.2 * rough(0.05, 5000, 11000) * np.exp(-seconds(0.05) * 70), 0.002),
    "x": lambda: shape(0.22 * rough(0.1, 3500, 9000) * np.sin(np.linspace(0, np.pi, int(0.1 * RATE))), 0.01),  # shaker
    "f": lambda: shape(0.32 * rough(0.14, 400, 2600) * np.exp(-seconds(0.14) * 20), 0.012),  # a puff of steam
    "1": lambda: drum(150, 98, 0.4, 10),
    "2": lambda: drum(205, 131, 0.34, 12),
    "3": lambda: drum(290, 196, 0.26, 15),
    "t": lambda: shape(0.5 * drum(640, 560, 0.08, 55), 0.002),  # a stick on wood
}


class Tune:
    """Time is counted in eighths. What sounds past the end goes on at the start, so the round has no seam."""

    def __init__(self, beats_a_minute, bar=8, swing=0.0):
        self.eighth = 30 / beats_a_minute
        self.bar = bar
        self.swing = swing
        self.sound = np.zeros(int(16 * bar * self.eighth * RATE))

    def add(self, sound, at, loud):
        late = self.swing if at % 2 == 1 else 0
        start = int((at + late) * self.eighth * RATE)
        where = (start + np.arange(len(sound))) % len(self.sound)
        np.add.at(self.sound, where, sound * loud)

    def melody(self, play, text, loud, first=0, hold=0.92, move=0):
        """'g4 a4:2 -:3' is a note of one eighth, one of two, and a rest of three. | is only for reading."""
        at = first * self.bar
        for word in text.replace("|", " ").split():
            name, _, length = word.partition(":")
            length = float(length or 1)
            if name != "-":
                for one in name.split("+"):
                    self.add(play(hz(one) * 2 ** (move / 12), length * self.eighth * hold), at, loud)
            at += length
        assert at % self.bar == 0, (text, at)
        return at / self.bar

    def beat(self, loud, bars=range(16), **lines):
        """One character for each step, spread over the bar: k='x...x...' uses the drum k. Capitals are not louder, * is."""
        for name, text in lines.items():
            text = text.replace(" ", "").replace("|", "")
            for bar in bars:
                for i, mark in enumerate(text):
                    if mark != ".":
                        self.add(DRUMS[name.removeprefix("_")](), (bar + i / len(text)) * self.bar, loud * (1.25 if mark == "*" else 1))

    def chords(self, play, names, pattern, loud, length=1.0, roll=0.0):
        """[pattern] says on which step of a bar the chord of that bar sounds."""
        for bar, name in enumerate(names.split()):
            for i, mark in enumerate(pattern):
                if mark == ".":
                    continue
                notes = CHORDS[name]
                if mark == "u":
                    notes = notes[::-1]
                for n, note in enumerate(notes):
                    self.add(play(hz(note), length * self.eighth), bar * self.bar + i * self.bar / len(pattern) + n * roll, loud * (0.8 if mark == "u" else 1))

    def picked(self, play, names, order, loud, length=1.0, move=0):
        """The notes of the chord one after the other: '0121' and so on, . is a rest."""
        for bar, name in enumerate(names.split()):
            for i, mark in enumerate(order):
                if mark != ".":
                    self.add(play(hz(CHORDS[name][int(mark)]) * 2 ** (move / 12), length * self.eighth), (bar + i / len(order)) * self.bar, loud)

    def low(self, play, names, pattern, loud, length=1.0):
        """The bass: r is the root of the bar's chord, 5 the fifth under it, 8 the octave."""
        for bar, name in enumerate(names.split()):
            root = hz(ROOTS[name])
            for i, mark in enumerate(pattern):
                if mark != ".":
                    freq = root * {"r": 1, "5": 0.75, "8": 2, "3": 1.5}[mark]
                    self.add(play(freq, length * self.eighth), (bar + i / len(pattern)) * self.bar, loud)


CHORDS = {
    "C": ["g3", "c4", "e4", "g4"], "G": ["g3", "b3", "d4", "g4"], "F": ["a3", "c4", "f4", "a4"], "D": ["a3", "d4", "f#4", "a4"],
    "A": ["a3", "c#4", "e4", "a4"], "Am": ["a3", "c4", "e4", "a4"], "Em": ["g3", "b3", "e4", "g4"], "Dm": ["a3", "d4", "f4", "a4"],
    "Bb": ["bb3", "d4", "f4", "bb4"], "Gm": ["g3", "bb3", "d4", "g4"], "Eb": ["g3", "bb3", "eb4", "g4"], "Bm": ["b3", "d4", "f#4", "b4"],
}
ROOTS = {
    "C": "c3", "G": "g2", "F": "f2", "D": "d3", "A": "a2", "Am": "a2", "Em": "e2", "Dm": "d3", "Bb": "bb2", "Gm": "g2", "Eb": "eb3", "Bm": "b2",
}


def jungle_drums():
    t = Tune(112)
    t.beat(0.62, _1="*.....x. ..x.x...", _2="..x..x.. x.....x.", _3="....x..x ...x..xx")
    t.beat(0.5, _t="x..x..x. ..x.x...")
    t.beat(0.4, _x="x.x.x.x.x.x.x.x.")
    t.beat(0.6, range(8, 16), k="x...x...x...x...")
    a = "g4 -:1 a4 c5 -:1 a4 g4 -:1 | e4 -:1 g4 a4 -:1 g4 e4 -:1 | d4 -:1 e4 g4 -:1 a4 c5 a4 | "
    b = "c5 -:1 d5 e5 -:1 d5 c5 -:1 | a4 -:1 c5 d5 -:1 c5 a4 -:1 | g4 a4 c5 a4 g4 -:1 e4 -:1 | "
    bars = t.melody(wood, a + "g4:2 -:2 g4 g4 -:2 |" + a + "c5:2 -:2 c5 c5 -:2 |" + b + "d4 e4 g4 -:1 d4 e4 g4 -:1 |" + a + "c5:2 g4:2 c4:2 -:2", 0.5)
    assert bars == 16
    t.low(bass, "C Am F G C Am F C Am F C G C Am F C", "r..r..5.", 0.42, 1.4)
    return t


def marching_feet():
    t = Tune(116)
    t.beat(0.75, S="x.......x.......")
    t.beat(0.62, s="....*.......*...")
    t.beat(0.75, r="x.xx..xxx.xx..xx")
    chords = "G G D D G C D G C C G G D D D G"
    t.low(tuba, chords, "r.5.r.5.", 0.6, 1.3)
    a = "d5:2 b4 d5 g5:2 d5:2 | e5 d5 c5 b4 a4:2 g4:2 | a4:2 a4 b4 c5:2 a4:2 | f#4 g4 a4 b4 a4:4 |"
    a2 = "d5:2 b4 d5 g5:2 d5:2 | e5 d5 c5 b4 c5:2 e5:2 | d5 c5 b4 a4 f#4:2 a4:2 | g4:2 b4:2 g4:4 |"
    b = "e5:2 c5 e5 g5:2 e5:2 | c5:2 e5:2 c5:4 | d5:2 b4 d5 g5:2 d5:2 | b4:2 d5:2 b4:4 | a4 b4 c5 a4 d5:2 a4:2 | c5 b4 a4 b4 c5:2 a4:2 | b4:2 d5 b4 a4:2 f#4:2 | g4:2 g4 g4 g4:4"
    assert t.melody(flute, a + a2 + b, 0.42) == 16
    return t


def beach_ukulele():
    t = Tune(104, swing=0.12)
    chords = "C Am F G C Am F G F G C Am F G C C"
    t.chords(ukulele, chords, "d.du.udu", 0.2, 1.2, roll=0.05)
    t.low(bass, chords, "r...5.r.", 0.5, 1.8)
    t.beat(0.6, x="x.x.x.x.x.x.x.x.", k="*.......x.x.....")
    t.beat(0.45, c="....x.......x...")
    a = "e5:2 g5 e5 -:1 c5 d5 e5 | c5:3 a4:2 -:3 | a4 c5 d5 f5 -:1 d5 c5 a4 | b4:2 d5 g4:2 -:3 |"
    a2 = "e5:2 g5 e5 -:1 c5 d5 e5 | a5:3 e5:2 -:3 | f5 e5 d5 c5 -:1 a4 c5 d5 | d5:2 b4 g4:2 -:3 |"
    b = "a4 c5 f5:2 -:1 f5 e5 d5 | d5 b4 g4:2 -:1 g4 a4 b4 | c5 e5 g5:2 -:1 e5 c5 d5 | e5:3 c5:2 -:3 | a4 c5 d5 f5 -:1 e5 d5 c5 | b4 d5 g5 d5 -:1 b4 a4 b4 | c5:3 e5 g5:2 e5:2 | c5:4 -:4"
    assert t.melody(ukulele, a + a2 + b, 0.55, hold=1.3) == 16
    return t


def banjo_hop():
    t = Tune(126, swing=0.08)
    chords = "G G C G G G D D G G C G G D G G"
    t.picked(banjo, chords, "0213021302130213", 0.24, 1.0)
    t.low(bass, chords, "r...5...", 0.65, 1.8)
    t.beat(0.62, k="x.......x.......", c="....x.......x...")
    t.beat(0.5, t="..x...x...x...x.")
    a = "b4 d5 g5 d5 b4 g4 a4 b4 | d5:2 b4:2 g4:4 | e5 g5 e5 c5 a4 c5 e5 c5 | d5:2 b4:2 d5:4 |"
    c = "b4 d5 g5 d5 b4 g4 a4 b4 | d5 e5 d5 b4 g4:2 b4:2 | a4 b4 a4 f#4 d4:2 f#4:2 | a4:2 d5:2 a4:4 |"
    d = "g4 b4 d5 b4 g5:2 d5:2 | e5 d5 b4 a4 g4:4 | e5 g5 e5 c5 a4 c5 e5 g5 | d5:2 b4:2 g4:4 | b4 d5 g5 d5 b4 d5 g5 d5 | f#5 d5 a4 d5 f#5 e5 d5 c5 | b4 d5 b4 a4 g4:2 b4:2 | g4:2 g4:2 g4:4"
    assert t.melody(banjo, a + c + d, 0.6, hold=1.2) == 16
    return t


def robot_dance():
    t = Tune(120)
    chords = "Am Am F G Am Am F G F G Am Am F G Am Am"
    t.beat(0.85, k="x...x...x...x...")
    t.beat(0.6, s="....x.......x...")
    t.beat(0.7, h="..x...x...x...x.")
    t.beat(0.55, t="x..x....x..x..x.")
    t.low(square, chords, "r.rr..8.r.r...8.", 0.36, 0.6)
    a = "a4 a4 -:1 c5 a4 -:1 g4 a4 | -:1 e4 g4 e4 a4:2 -:2 | f4 f4 -:1 a4 c5 -:1 a4 f4 | g4 -:1 b4 -:1 d5 b4 g4 -:1 |"
    a2 = "a4 a4 -:1 c5 e5 -:1 d5 c5 | -:1 a4 c5 a4 e5:2 -:2 | f5 e5 c5 a4 f4 -:1 a4 c5 | b4 d5 b4 g4 e4 -:1 g4 -:1 |"
    b = "c5 -:1 c5 a4 -:1 f4 a4 c5 | d5 -:1 d5 b4 -:1 g4 b4 d5 | e5 d5 c5 a4 e5 d5 c5 a4 | e5:2 a4:2 -:4 | c5 -:1 c5 a4 -:1 f4 a4 c5 | d5 -:1 b4 g4 b4 d5 g5 d5 | e5 e5 -:1 c5 a4 -:1 c5 d5 | a4 -:1 a4 -:1 a4:2 -:2"
    assert t.melody(square, a + a2 + b, 0.42, hold=0.6) == 16
    t.picked(square, chords, "0.1.2.3.2.1.0.1.", 0.1, 0.4, move=12)
    return t


def pirate_sea_song():
    t = Tune(168, bar=6)
    chords = "Dm Am C C Dm Dm A Dm F F C C Dm Bb A Dm"
    t.beat(0.85, S="x.....", c="...x..")
    t.beat(0.7, x="x.xx.x")
    t.low(tuba, chords, "r..5..", 0.55, 2.4)
    t.chords(accordion, chords, ".dd.dd", 0.055, 0.6)
    a = "d5:2 d5 d5 e5 f5 | e5:2 d5 a4:3 | c5:2 c5 c5 d5 e5 | d5:2 c5 g4:3 | d5:2 d5 d5 e5 f5 | g5:2 f5 e5:2 d5 | c#5:2 d5 e5:2 c#5 | d5:3 d5:3 |"
    b = "f5:2 f5 a5:2 f5 | f5:2 g5 a5:3 | e5:2 e5 g5:2 e5 | e5:2 f5 g5:3 | f5:2 e5 d5:2 a4 | bb4:2 d5 f5:2 d5 | e5:2 d5 c#5:2 e5 | d5:3 d5:3"
    assert t.melody(accordion, a + b, 0.24) == 16
    return t


def dino_stomp():
    t = Tune(98)
    t.beat(1.0, S="*...*...........")
    t.beat(0.8, c="........*.......")
    t.beat(0.55, _1="............x.x.", _2=".............x.x")
    t.beat(0.5, x="x...x...x...x...")
    chords = "Dm Dm Dm C Dm Dm Bb C Bb C Dm Dm Bb C Dm Dm"
    t.low(tuba, chords, "r.r..r8.", 0.7, 0.9)
    a = "d4:2 d4 f4 -:1 d4 g4:2 | f4 d4 c4:2 d4:2 -:2 | d4:2 d4 f4 -:1 g4 a4:2 | g4 e4 c4:2 g4:2 -:2 |"
    a2 = "d4:2 d4 f4 -:1 d4 g4:2 | a4 g4 f4:2 d4:2 -:2 | bb4:2 a4 g4 -:1 f4 d4:2 | e4 g4 c5:2 e4:2 -:2 |"
    b = "d5:2 bb4 f4 -:1 bb4 d5:2 | c5:2 g4 e4 -:1 g4 c5:2 | a4 -:1 a4 f4 d4 f4 a4 -:1 | d4:2 f4:2 a4:2 -:2 | d5:2 bb4 f4 -:1 bb4 d5:2 | e5 c5 g4 e4 g4 c5 e5 -:1 | d5:2 a4 f4 -:1 a4 g4 f4 | d4:2 d4:2 d4:2 -:2"
    assert t.melody(horn, a + a2 + b, 0.34) == 16
    return t


def night_train():
    t = Tune(128, swing=0.3)
    chords = "Am Am Dm Am Am Am Em Am F F Am Am Dm Em Am Am"
    t.beat(0.85, f="*.x.*.x.*.x.*.x.")
    t.beat(0.45, f=".x...x...x...x..")
    t.beat(0.7, k="x.......x.......", s="....x.......x...")
    t.low(bass, chords, "r3835383", 0.55, 1.0)
    a = "a4:2 c5 d5 -:1 e5 d5 c5 | a4:4 -:4 | d5:2 f5 e5 -:1 d5 c5 d5 | e5:4 -:2 e5 d5 |"
    a2 = "c5:2 a4 c5 -:1 d5 e5 g5 | e5:4 -:4 | g5:2 e5 d5 -:1 b4 g4 b4 | a4:4 -:4 |"
    b = "a4:2 c5 f5 -:1 e5 c5 a4 | c5:4 -:4 | e5:2 d5 c5 -:1 a4 c5 d5 | e5:4 -:4 | f5:2 e5 d5 -:1 a4 d5 f5 | e5:2 d5 b4 -:1 g4 b4 d5 | c5 a4 -:1 e5 d5 c5 a4 g4 | a4:4 -:4"
    assert t.melody(organ, a + a2 + b, 0.36) == 16
    for bar in (1, 5, 9, 13):
        for note in ("e4", "g4", "a4"):
            t.add(flute(hz(note), 0.5), bar * 8 + 5, 0.13)
            t.add(flute(hz(note), 0.9), bar * 8 + 6.5, 0.13)
    return t


def space_synth():
    t = Tune(118)
    chords = "F F G G Am Am G G F F G G Am G F G"
    t.beat(0.8, k="x.......x.x.....")
    t.beat(0.55, c="....x.......x...")
    t.beat(0.6, h="x.x.x.x.x.x.x.x.")
    t.chords(pad, chords, "d", 0.11, 8.2)
    t.low(synth, chords, "r..r..r.", 0.4, 1.2)
    t.picked(synth, chords, "0123210123212321", 0.13, 0.5, move=12)
    a = "c5:3 a4:3 c5:2 | f5:4 e5:4 | d5:3 b4:3 d5:2 | g5:4 d5:4 | e5:3 c5:3 e5:2 | a5:4 g5:2 e5:2 | d5:3 e5:3 d5:2 | b4:4 -:4 |"
    b = "c5:2 f5:2 a5:2 f5:2 | e5:3 c5:3 a4:2 | b4:2 d5:2 g5:2 d5:2 | d5:3 b4:3 g4:2 | c5:2 e5:2 a5:2 e5:2 | d5:3 g5:3 d5:2 | c5:3 a4:3 f4:2 | g4:4 b4:4"
    assert t.melody(synth, a + b, 0.38) == 16
    return t


def hero_parade():
    t = Tune(120)
    chords = "Bb Bb Eb F Bb Gm F Bb Eb Eb Bb Bb Gm Eb F Bb"
    t.beat(0.85, S="x.......x.......")
    t.beat(0.62, s="....*.......*.*.")
    t.beat(0.75, r="..xx..xx..xxx.xx")
    t.low(tuba, chords, "r.5.r.5.", 0.62, 1.4)
    t.chords(horn, chords, "..d...d.", 0.07, 0.8)
    a = "f4 f4 bb4:2 -:1 f4 bb4 c5 | d5:4 bb4:2 -:2 | eb5:2 d5 c5 -:1 bb4 g4 bb4 | c5:4 f4:2 -:2 |"
    a2 = "f4 f4 bb4:2 -:1 f4 bb4 c5 | d5:3 eb5 d5:2 bb4:2 | c5:2 a4 c5 -:1 d5 c5 a4 | bb4:4 -:4 |"
    b = "g4 g4 eb5:2 -:1 d5 c5 bb4 | g4:3 bb4 eb5:4 | f4 f4 d5:2 -:1 c5 bb4 a4 | f4:3 bb4 d5:4 | d5:2 bb4 g4 -:1 bb4 d5:2 | eb5:2 c5 g4 -:1 bb4 eb5:2 | f5 eb5 d5 c5 a4:2 c5:2 | bb4:2 bb4 bb4 bb4:4"
    assert t.melody(horn, a + a2 + b, 0.36) == 16
    return t


def turbo_groove_track():
    t = Tune(132)
    chords = "Gm Gm Bb C Gm Gm Eb F Bb C Gm Gm Eb F Gm Gm"
    t.beat(0.85, k="x..x..x.x..x..x.")
    t.beat(0.7, s="....*.......*...")
    t.beat(0.6, h="x.xxx.x.x.xxx.x.")
    t.low(square, chords, "rr.8r.r.rr.8r.8.", 0.34, 0.5)
    a = "g4 bb4 d5 g4 -:1 f5 d5 -:1 | c5 bb4 g4 -:1 bb4 c5 d5 -:1 | d5 f5 d5 bb4 -:1 d5 f5 -:1 | e5 c5 g4 c5 e5:2 -:2 |"
    a2 = "g4 bb4 d5 g4 -:1 f5 d5 -:1 | g5 f5 d5 -:1 c5 bb4 g4 -:1 | eb5 g5 eb5 bb4 -:1 g4 bb4 -:1 | c5 a4 f4 a4 c5:2 -:2 |"
    b = "f5:2 d5 bb4 -:1 d5 f5:2 | g5:2 e5 c5 -:1 e5 g5:2 | d5 g4 d5 g4 f5 d5 c5 bb4 | g4:2 -:2 d5:2 -:2 | eb5:2 bb4 g4 -:1 bb4 eb5:2 | f5:2 c5 a4 -:1 c5 f5:2 | g5 d5 bb4 d5 g5 f5 d5 c5 | bb4 g4 -:1 g4 g4:2 -:2"
    assert t.melody(square, a + a2 + b, 0.4, hold=0.75) == 16
    return t


def starlight_serenade_track():
    t = Tune(100)
    chords = "C Em F G C Em F G Am Em F C F G C C"
    t.chords(pad, chords, "d", 0.09, 8.2)
    t.picked(harp, chords, "01232123", 0.4, 1.6)
    t.low(bass, chords, "r...5...", 0.5, 3)
    t.beat(0.6, k="x.......x.......", x="..x...x...x...x.")
    a = "e5:3 g5 e5:2 c5:2 | b4:4 g4:4 | a4:3 c5 f5:2 e5:2 | d5:6 -:2 | e5:3 g5 c6:2 g5:2 | g5:4 b4:4 | a4:2 c5:2 a5:2 g5:2 | g5:6 -:2 |"
    b = "a5:3 g5 e5:2 c5:2 | b4:3 e5 g5:4 | f5:3 e5 c5:2 a4:2 | g4:3 c5 e5:4 | f5:2 a5:2 g5:2 f5:2 | d5:2 g5:2 f5:2 d5:2 | e5:3 d5 c5:4 | c5:6 -:2"
    assert t.melody(flute, a + b, 0.36) == 16
    return t


TUNES = [
    jungle_drums, marching_feet, beach_ukulele, banjo_hop, robot_dance, pirate_sea_song, dino_stomp, night_train, space_synth, hero_parade,
    turbo_groove_track, starlight_serenade_track,
]


def item(make):
    """The id of the shop item. The first two are older than the others."""
    return make.__name__ if make.__name__.endswith("_track") else f"toy3d_music_{make.__name__}"


def loudness(sound):
    """Of the louder half, with the deep notes that a tablet can't play left out."""
    spectrum = np.fft.rfft(sound)
    f = np.fft.rfftfreq(len(sound), 1 / RATE)
    heard = np.fft.irfft(spectrum * (f**2 / (f**2 + 200**2)), len(sound))
    parts = np.sqrt(np.mean(heard[: len(heard) // 4800 * 4800].reshape(-1, 4800) ** 2, axis=1))
    return np.sqrt(np.mean(np.sort(parts)[len(parts) // 2 :] ** 2))


def finish(sound):
    """All equally loud, and the highest points bent, so nothing crackles."""
    sound = sound * 0.13 / loudness(sound)
    return np.tanh(sound * 1.1) / 1.1


def main():
    wanted = sys.argv[1:] or [make.__name__ for make in TUNES]
    OUT.mkdir(parents=True, exist_ok=True)
    rounds = {}
    for old in OUT.glob("*.webm"):
        if old.stem not in map(item, TUNES):
            old.unlink()
    for make in TUNES:
        # Each has its own noise, so one alone comes out as it does among the others.
        rng.bit_generator.state = np.random.default_rng(len(make.__name__)).bit_generator.state
        sound = finish(make().sound)
        rounds[item(make)] = len(sound) / RATE
        if make.__name__ not in wanted:
            continue
        lead = int(LEAD * RATE)
        file = OUT / f"{item(make)}.webm"
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-c:a", "libopus", "-b:a", "32k",
             "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", str(file)],
            input=np.concatenate([sound[-lead:], sound, sound[:lead]]).astype(np.float32).tobytes(), check=True,
        )
        print(f"{make.__name__}: {len(sound) / RATE:.3f} s, {file.stat().st_size // 1024} KB, peak {np.abs(sound).max():.2f}")
    lines = "".join(f"  {name}: {length:.5f},\n" for name, length in rounds.items())
    TABLE.write_text(
        "// The battle music of the shop, by the id of the item: how many seconds one round of each tune takes. Written by scripts/music/make_tunes.py.\n"
        "// The tune itself is public/assets/music/<item>.webm, and a round starts TUNE_LEAD seconds after the start of the file.\n"
        f"export const TUNE_LEAD = {LEAD};\n\nexport const BATTLE_TUNES = Object.freeze({{\n{lines}}});\n"
    )


if __name__ == "__main__":
    main()
