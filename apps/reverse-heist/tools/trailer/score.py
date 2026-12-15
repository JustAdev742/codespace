#!/usr/bin/env python3
"""The trailer's score and sound design, synthesised from scratch and placed from edl.json.

D minor, 120 BPM: a bar is two seconds, so the edit's cuts and title cards fall on the music's
grid. Writes out/score.wav (48 kHz, stereo, 24-bit). Needs numpy and scipy.
"""
import json
import math
import os
import wave

import numpy as np
from scipy import signal as sg

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
EDL = json.load(open(os.path.join(HERE, "edl.json")))
LENGTH = EDL["length"]
N = int(SR * (LENGTH + 3))
BEAT = 60 / EDL["bpm"]
BAR = 4 * BEAT
rng = np.random.default_rng(20261215)

music = np.zeros((2, N))
sfx = np.zeros((2, N))
verb = np.zeros((2, N))  # send to the hall
room = np.zeros((2, N))  # send to the small room (the desk, the radio)


# ------------------------------------------------------------------ basics

def tt(n):
    return np.arange(n) / SR


def ix(t):
    return int(round(t * SR))


def place(bus, x, t, gain=1.0, pan=0.0):
    """adds a mono or stereo signal to a bus at time t (seconds)"""
    i = ix(t)
    if i >= bus.shape[1]:
        return
    if x.ndim == 1:
        a = (pan + 1) * math.pi / 4
        x = np.vstack([x * math.cos(a), x * math.sin(a)])
    n = min(x.shape[1], bus.shape[1] - i)
    if i < 0:
        x = x[:, -i:]
        n = min(x.shape[1], bus.shape[1])
        i = 0
    bus[:, i : i + n] += gain * x[:, :n]


def midi(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def phase_of(freq, n, start=None):
    f = np.broadcast_to(np.asarray(freq, float), (n,))
    ph = np.cumsum(f) / SR + (rng.random() if start is None else start)
    return ph % 1.0, f / SR


def saw(freq, n, start=None):
    """band-limited sawtooth (polyBLEP)"""
    ph, dt = phase_of(freq, n, start)
    y = 2 * ph - 1
    m = ph < dt
    t = ph[m] / dt[m]
    y[m] -= t + t - t * t - 1
    m = ph > 1 - dt
    t = (ph[m] - 1) / dt[m]
    y[m] -= t * t + t + t + 1
    return y


def square(freq, n, start=None):
    s = rng.random() if start is None else start
    return 0.5 * (saw(freq, n, s) - saw(freq, n, (s + 0.5) % 1))


def sine(freq, n, start=0.0):
    f = np.broadcast_to(np.asarray(freq, float), (n,))
    return np.sin(2 * np.pi * (np.cumsum(f) / SR + start))


def noise(n):
    return rng.standard_normal(n)


def pink(n):
    w = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = f[1]
    y = np.fft.irfft(w / np.sqrt(f), n)
    return y / (np.std(y) + 1e-12)


def brown(n):
    y = np.cumsum(rng.standard_normal(n))
    y = hp(y, 20)
    return y / (np.std(y) + 1e-12)


def _sos(kind, f, order):
    return sg.butter(order, f, kind, fs=SR, output="sos")


def lp(x, f, order=2):
    return sg.sosfilt(_sos("low", min(f, SR / 2 - 100), order), x)


def hp(x, f, order=2):
    return sg.sosfilt(_sos("high", f, order), x)


def bp(x, lo, hi, order=2):
    return sg.sosfilt(_sos("band", [lo, min(hi, SR / 2 - 100)], order), x)


def sweep(x, fc_of_t, kind="lp", q=0.7):
    """a filter whose frequency moves over time, applied in the STFT domain"""
    nper = 2048
    f, t, Z = sg.stft(x, fs=SR, nperseg=nper, noverlap=nper * 3 // 4, boundary="even")
    fc = np.maximum(20.0, fc_of_t(t))[None, :]
    F = np.maximum(f[:, None], 1.0)
    if kind == "lp":
        mask = 1.0 / np.sqrt(1.0 + (F / fc) ** 8)
    else:
        mask = np.exp(-0.5 * ((np.log2(F) - np.log2(fc)) / q) ** 2)
    _, y = sg.istft(Z * mask, fs=SR, nperseg=nper, noverlap=nper * 3 // 4, boundary=True)
    return y[: len(x)] if len(y) >= len(x) else np.pad(y, (0, len(x) - len(y)))


def ramp(n, attack, release=0.0, total=None):
    """an envelope: smooth attack, hold, smooth release ending at sample n"""
    t = tt(n)
    e = np.ones(n)
    if attack > 0:
        k = np.clip(t / attack, 0, 1)
        e *= k * k * (3 - 2 * k)
    if release > 0:
        end = (total if total is not None else n / SR)
        k = np.clip((end - t) / release, 0, 1)
        e *= k * k * (3 - 2 * k)
    return e


def declick(x, ms=3):
    n = min(len(x) // 2, int(SR * ms / 1000))
    if n > 0:
        w = np.linspace(0, 1, n)
        x[:n] *= w
        x[-n:] *= w[::-1]
    return x


# ------------------------------------------------------------------ instruments

def pad(notes, t0, dur, gain, cutoff=900.0, attack=1.2, release=1.6, width=0.8, voices=(-13, -6, 0, 6, 13)):
    n = ix(dur + release)
    out = np.zeros((2, n))
    for m in notes:
        f = midi(m)
        for v, c in enumerate(voices):
            y = saw(f * 2 ** (c / 1200), n)
            a = ((v / (len(voices) - 1)) * 2 - 1) * width
            ang = (a + 1) * math.pi / 4
            out[0] += y * math.cos(ang)
            out[1] += y * math.sin(ang)
    out[0] = lp(out[0], cutoff, 2)
    out[1] = lp(out[1], cutoff, 2)
    e = ramp(n, attack, release, total=dur + release)
    out *= e * gain / math.sqrt(len(notes) * len(voices))
    place(music, out, t0)
    place(verb, out, t0, 0.45)


def bell(m, t0, gain, dur=4.5, bright=1.0, pan=0.0):
    n = ix(dur)
    t = tt(n)
    f = midi(m)
    idx = 2.4 * bright * np.exp(-t / 0.7)
    y = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * 3.5 * t))
    y += 0.3 * np.sin(2 * np.pi * 2.0 * f * t) * np.exp(-t / 0.5)
    y *= np.minimum(1, t / 0.003) * np.exp(-t / 1.7)
    y = declick(y)
    place(music, y, t0, gain, pan)
    place(verb, y, t0, gain * 0.9, pan)


def felt_piano(m, t0, gain, dur=6.0, pan=0.0):
    n = ix(dur)
    t = tt(n)
    f = midi(m)
    y = np.zeros(n)
    for h in range(1, 10):
        fh = f * h * math.sqrt(1 + 0.0003 * h * h)
        y += (1 / h**1.4) * np.sin(2 * np.pi * fh * t + rng.random() * 6.28) * np.exp(-t / (3.2 / (1 + 0.55 * (h - 1))))
    y = lp(y, 1900, 2)
    y *= np.minimum(1, t / 0.008)
    ham = lp(noise(ix(0.04)), 1400) * np.exp(-tt(ix(0.04)) / 0.01) * 0.04
    y[: len(ham)] += ham
    y = declick(y)
    place(music, y, t0, gain, pan)
    place(verb, y, t0, gain * 0.7, pan)


def braam(t0, gain, root=38, dur=3.4, bright=1.0):
    """the big brass-and-sub hit under a title card"""
    n = ix(dur)
    t = tt(n)
    y = np.zeros(n)
    drop = 1 - 0.018 * (1 - np.exp(-t / 0.9))
    for m in (root - 12, root, root + 7, root + 12):
        for c in (-11, 0, 11):
            y += saw(midi(m) * 2 ** (c / 1200) * drop, n)
    y = np.tanh(y * 0.45)
    y = sweep(y, lambda s: 260 + 2900 * bright * np.exp(-s / 0.42), "lp")
    y *= np.minimum(1, t / 0.012) * np.exp(-t / 1.25)
    sub = sine(28 + 32 * np.exp(-t / 0.22), n) * np.exp(-t / 1.1)
    crack = lp(noise(n), 4500) * np.exp(-t / 0.05)
    thump = sine(55 + 60 * np.exp(-t / 0.02), n) * np.exp(-t / 0.18)
    out = 0.62 * y + 0.62 * sub + 0.34 * crack + 0.45 * thump
    out = declick(out, 1)
    place(music, out, t0, gain)
    place(verb, out, t0, gain * 0.55)


def boom(t0, gain, length=2.5):
    n = ix(length)
    t = tt(n)
    y = 0.7 * sine(30 + 40 * np.exp(-t / 0.18), n) * np.exp(-t / 0.8)
    y += 0.4 * lp(noise(n), 300) * np.exp(-t / 0.35)
    place(music, declick(y, 1), t0, gain)
    place(verb, y, t0, gain * 0.3)


def kick(t0, gain=1.0):
    n = ix(0.5)
    t = tt(n)
    y = sine(46 + 115 * np.exp(-t / 0.032), n) * np.exp(-t / 0.26)
    c = hp(noise(ix(0.005)), 2500) * 0.35
    y[: len(c)] += c
    place(music, declick(y, 1), t0, gain)


def taiko(t0, gain=1.0, pan=0.0):
    n = ix(1.4)
    t = tt(n)
    body = sine(60 + 45 * np.exp(-t / 0.045), n) * np.exp(-t / 0.42)
    skin = lp(noise(n), 1100) * np.exp(-t / 0.06) * 0.55
    y = declick(body + skin, 1)
    place(music, y, t0, gain, pan)
    place(verb, y, t0, gain * 0.45, pan)


def snare(t0, gain=1.0, verb_send=0.7):
    n = ix(0.6)
    t = tt(n)
    nz = bp(noise(n), 1400, 9000) * np.exp(-t / 0.13)
    body = sine(185 * (1 + 0.1 * np.exp(-t / 0.01)), n) * np.exp(-t / 0.05) * 0.7
    y = declick(nz + body, 1)
    place(music, y, t0, gain)
    place(verb, y, t0, gain * verb_send)


def hat(t0, gain=1.0, open_=False, pan=0.25):
    n = ix(0.35 if open_ else 0.09)
    t = tt(n)
    y = hp(noise(n), 7000, 4) * np.exp(-t / (0.1 if open_ else 0.02))
    place(music, declick(y, 1), t0, gain, pan)


def bass(m, t0, dur, gain):
    n = ix(dur + 0.04)
    t = tt(n)
    f = midi(m)
    y = 0.6 * saw(f, n) + 0.45 * saw(f * 1.006, n) + 0.7 * sine(f / 2, n)
    dark = lp(y, 160, 2)
    brt = lp(y, 1300, 2)
    k = np.exp(-t / 0.075)
    y = (dark + (brt - dark) * k) * np.minimum(1, t / 0.004) * ramp(n, 0, 0.03, total=dur + 0.04)
    place(music, y, t0, gain)


def ost(m, t0, gain, length=0.2, pan=0.0):
    n = ix(length)
    t = tt(n)
    f = midi(m)
    y = 0.6 * saw(f, n) + 0.25 * square(f * 2, n)
    dark = lp(y, 650, 2)
    brt = lp(y, 3600, 2)
    y = (dark + (brt - dark) * np.exp(-t / 0.05)) * np.minimum(1, t / 0.002) * np.exp(-t / 0.1)
    y = declick(y, 1)
    place(music, y, t0, gain, pan)
    place(verb, y, t0, gain * 0.25, pan)
    # a dotted-eighth echo on the other side widens it
    place(music, y, t0 + 0.75 * BEAT, gain * 0.32, -pan if pan else 0.5)


def riser(t0, dur, gain, top=9000.0):
    n = ix(dur)
    t = tt(n)
    k = np.clip(t / dur, 0, 1)
    nz = sweep(noise(n), lambda s: 250 * (top / 250) ** np.clip(s / dur, 0, 1), "bp", q=0.55)
    f = midi(50) * 2 ** k
    tone = lp(saw(f, n) + 0.6 * saw(f * 1.498, n) + 0.4 * saw(f * 2.003, n), 5000) * 0.22
    y = (nz + tone) * k**2.4
    y = declick(y, 2)
    place(music, y, t0, gain)
    place(verb, y, t0, gain * 0.35)


def swell(t_end, dur, gain):
    """a reversed cymbal into t_end"""
    n = ix(dur)
    t = tt(n)
    y = hp(noise(n), 3000) * np.exp(-t / (dur * 0.35))
    y = declick(y[::-1].copy(), 1)
    place(music, y, t_end - dur, gain)
    place(verb, y, t_end - dur, gain * 0.5)


def crash(t0, gain):
    n = ix(3.0)
    t = tt(n)
    y = hp(noise(n), 2500) * np.exp(-t / 0.9)
    y += 0.3 * bp(noise(n), 400, 1200) * np.exp(-t / 0.2)
    place(music, declick(y, 1), t0, gain, 0.1)
    place(verb, y, t0, gain * 0.6)


# ------------------------------------------------------------------ sound design

def static_burst(t0, dur, gain, pan=0.0):
    n = ix(dur)
    t = tt(n)
    flutter = np.repeat(rng.random(n // 600 + 2), 600)[:n]
    y = bp(noise(n), 900, 7500) * (0.4 + 0.6 * flutter) * ramp(n, 0.004, dur * 0.6)
    click = hp(noise(ix(0.004)), 1500) * 1.5
    y[: len(click)] += click
    place(sfx, y, t0, gain, pan)


def power_on(t0, gain):
    n = ix(0.7)
    t = tt(n)
    thunk = sine(52 + 40 * np.exp(-t / 0.03), n) * np.exp(-t / 0.12)
    whine = sine(300 + 2200 * (1 - np.exp(-t / 0.15)), n) * np.exp(-t / 0.18) * 0.12
    st = bp(noise(n), 1500, 7000) * np.exp(-t / 0.25) * 0.35
    place(sfx, declick(thunk + whine + st, 1), t0, gain)
    place(room, thunk + st, t0, gain * 0.3)


def squelch(t0, gain, on=True):
    n = ix(0.09 if on else 0.13)
    t = tt(n)
    y = bp(noise(n), 500, 3600) * np.exp(-t / (0.03 if on else 0.05))
    y += sine(1650 if on else 1250, n) * np.exp(-t / 0.02) * 0.25
    y[: ix(0.002)] += 0.8
    place(sfx, declick(y, 1), t0, gain, -0.2)
    place(room, y, t0, gain * 0.3)


def radio_chatter(t0, dur, gain, clear_at=None):
    """unintelligible voice through a handset: a buzzing source shaped by moving vowel formants"""
    n = ix(dur)
    t = tt(n)
    # syllables
    env = np.zeros(n)
    pos = 0.05
    while pos < dur - 0.1:
        ln = 0.08 + rng.random() * 0.16
        a = ix(pos)
        b = min(n, ix(pos + ln))
        if b > a:
            w = np.sin(np.linspace(0, math.pi, b - a)) ** 0.6
            env[a:b] = np.maximum(env[a:b], w * (0.5 + 0.5 * rng.random()))
        pos += ln + (0.02 + rng.random() * 0.06 if rng.random() > 0.15 else 0.25)
    pitch = 118 + 18 * np.interp(t, np.linspace(0, dur, 9), rng.random(9)) + 6 * np.sin(2 * np.pi * 4.5 * t)
    src = saw(pitch, n) + 0.15 * noise(n)
    vowels = [(730, 1090), (530, 1840), (270, 2290), (570, 840), (440, 1020), (660, 1720)]
    seq = [vowels[rng.integers(len(vowels))] for _ in range(int(dur * 7) + 2)]
    f1 = np.interp(t, np.linspace(0, dur, len(seq)), [v[0] for v in seq])
    f2 = np.interp(t, np.linspace(0, dur, len(seq)), [v[1] for v in seq])
    y = sweep(src, lambda s: np.interp(s, t, f1), "bp", q=0.35) + 0.7 * sweep(src, lambda s: np.interp(s, t, f2), "bp", q=0.3)
    y = bp(y * env, 320, 3100, 3)
    y = np.tanh(y / (np.std(y) + 1e-9) * 0.9)
    hiss = bp(noise(n), 400, 4000) * 0.22
    clarity = np.ones(n) * 0.35 if clear_at is None else np.where(t < clear_at, 0.35, 1.0)
    out = (y * clarity + hiss * (1.25 - clarity * 0.6)) * ramp(n, 0.02, 0.08)
    place(sfx, out, t0, gain, -0.15)
    place(room, out, t0, gain * 0.25)


def decode_chirp(t0, gain):
    for j, f in enumerate((1180, 1580, 2360)):
        n = ix(0.035)
        y = declick(sine(f, n) * np.exp(-tt(n) / 0.02), 1)
        place(sfx, y, t0 + j * 0.032, gain, 0.2)


def ui_beep(t0, gain, f1=1480, f2=2220):
    for j, f in enumerate((f1, f2)):
        n = ix(0.06)
        y = declick(square(f, n) * np.exp(-tt(n) / 0.035), 1)
        y = lp(y, 5000)
        place(sfx, y, t0 + j * 0.07, gain, 0.15)
        place(room, y, t0 + j * 0.07, gain * 0.2)


def lock_clunk(t0, gain, pan=0.0):
    n = ix(0.4)
    t = tt(n)
    thump = sine(70 + 50 * np.exp(-t / 0.015), n) * np.exp(-t / 0.07)
    click = bp(noise(n), 2000, 7000) * np.exp(-t / 0.008) * 0.8
    ring = sum(np.sin(2 * np.pi * f * t) * a for f, a in ((820, 0.2), (1370, 0.14), (2110, 0.1))) * np.exp(-t / 0.09)
    y = declick(thump + click + ring, 1)
    place(sfx, y, t0, gain, pan)
    place(room, y, t0, gain * 0.4, pan)


def alarm(t0, dur, gain):
    n = ix(dur)
    t = tt(n)
    which = (np.floor(t / 0.3) % 2).astype(bool)
    f = np.where(which, 940.0, 740.0)
    y = lp(square(f, n), 3800, 2) * ramp(n, 0.02, 0.15)
    place(sfx, y, t0, gain, 0.35)
    place(verb, y, t0, gain * 0.6, 0.35)


def bang(t0, gain):
    n = ix(1.6)
    t = tt(n)
    y = lp(noise(n), 6000) * np.exp(-t / 0.09) * 1.2
    y += sine(42 + 70 * np.exp(-t / 0.04), n) * np.exp(-t / 0.45) * 1.1
    deb = np.zeros(n)
    for _ in range(40):
        a = ix(0.05 + rng.random() * 0.9)
        m = min(n - a, ix(0.01))
        if m > 0:
            deb[a : a + m] += bp(noise(m), 2000, 8000) * rng.random() * 0.5
    y += deb * np.exp(-t / 0.5)
    place(sfx, declick(y, 1), t0, gain)
    place(verb, y, t0, gain * 0.5)


def vault_door(t0, gain):
    for j, d in enumerate((0.0, 0.22, 0.44)):
        lock_clunk(t0 + d, gain * (0.9 - j * 0.1), -0.2 + 0.2 * j)
    n = ix(2.4)
    t = tt(n)
    groan = lp(saw(38 + 4 * np.sin(2 * np.pi * 1.3 * t) + 6 * t, n), 420) * ramp(n, 0.3, 0.8) * 0.7
    slide = sweep(noise(n), lambda s: 400 + 1800 * np.clip(s / 1.2, 0, 1), "bp", q=0.4) * ramp(n, 0.4, 0.9) * 0.3
    place(sfx, groan + slide, t0 + 0.55, gain)
    place(verb, groan, t0 + 0.55, gain * 0.4)


def siren(t0, dur, gain, period=4.4, pan=0.0):
    n = ix(dur)
    t = tt(n)
    f = 720 + 560 * (0.5 - 0.5 * np.cos(2 * np.pi * t / period))
    y = sine(f, n) + 0.35 * sine(2 * f, n) + 0.12 * sine(3 * f, n)
    y = lp(y, 2600) * ramp(n, 0.6, 0.4)
    place(sfx, y, t0, gain, pan)
    place(verb, y, t0, gain * 1.0, pan)


def paper_slap(t0, gain):
    n = ix(0.5)
    t = tt(n)
    y = lp(noise(n), 2800) * np.exp(-t / 0.035) + sine(95, n) * np.exp(-t / 0.06) * 0.8
    y += hp(noise(n), 3000) * np.exp(-t / 0.12) * 0.15
    place(sfx, declick(y, 1), t0, gain)
    place(room, y, t0, gain * 0.4)


def tick(t0, gain, tock=False):
    n = ix(0.06)
    t = tt(n)
    f = 2300 if tock else 2900
    y = bp(noise(n), f * 0.7, f * 1.4) * np.exp(-t / 0.006) + np.sin(2 * np.pi * f * t) * np.exp(-t / 0.012) * 0.4
    place(sfx, declick(y, 1), t0, gain, 0.4)
    place(room, y, t0, gain * 0.4, 0.4)


def rain(t0, dur, gain):
    n = ix(dur)
    y = bp(pink(n), 250, 6500)
    drops = np.zeros(n)
    for _ in range(int(dur * 60)):
        a = rng.integers(0, max(1, n - 400))
        drops[a : a + 400] += bp(noise(400), 1800, 6000) * np.exp(-tt(400) / 0.002) * rng.random()
    out = np.vstack([y + drops * 0.6, pink(n) * 0.2 + np.roll(y, 911) + np.roll(drops, 1777) * 0.6])
    out[0] = lp(out[0], 7000)
    out[1] = lp(out[1], 7000)
    out *= ramp(n, 0.5, 0.8)
    place(sfx, out, t0, gain)


def thunder(t0, gain):
    n = ix(5.0)
    t = tt(n)
    y = lp(brown(n), 260, 2) * (np.minimum(1, t / 0.4)) * np.exp(-t / 1.6)
    crack = bp(noise(n), 300, 3000) * np.exp(-t / 0.15) * np.minimum(1, t / 0.02) * 0.4
    place(sfx, y + crack, t0, gain, -0.3)
    place(verb, y, t0, gain * 0.3)


def hum(t0, dur, gain):
    n = ix(dur)
    t = tt(n)
    y = (np.sin(2 * np.pi * 50 * t) + 0.5 * np.sin(2 * np.pi * 100 * t) + 0.25 * np.sin(2 * np.pi * 150 * t)) * 0.4
    y += lp(pink(n), 900) * 0.5
    place(sfx, y * ramp(n, 0.4, 0.5), t0, gain)


def tinnitus(t0, dur, gain):
    n = ix(dur)
    y = np.sin(2 * np.pi * 3520 * tt(n)) * ramp(n, 0.25, 1.0)
    place(sfx, y, t0, gain)


def drone(t0, dur, gain, notes=(26, 33)):
    n = ix(dur)
    t = tt(n)
    y = np.zeros(n)
    for j, m in enumerate(notes):
        y += np.sin(2 * np.pi * midi(m) * t + j) * (0.8 + 0.2 * np.sin(2 * np.pi * (0.07 + 0.03 * j) * t))
    wind = lp(pink(n), 380) * 0.5
    out = (y * 0.7 + wind) * ramp(n, 1.5, 2.0)
    place(music, out, t0, gain)


# ------------------------------------------------------------------ the score

CH = {  # chords as MIDI notes
    "Dm": (50, 53, 57),
    "Bb": (46, 50, 53),
    "Gm": (43, 46, 50),
    "A": (45, 49, 52),
    "C": (48, 52, 55),
    "F": (41, 45, 48),
    "Dm9": (50, 57, 64, 65),
}
ROOT = {"Dm": 38, "Bb": 34, "Gm": 31, "A": 33, "C": 36, "F": 29}


def act_one():
    drone(0.4, 24.0, 0.16)
    pad(CH["Dm"], 1.0, 5.0, 0.22, cutoff=700, attack=2.5)
    pad(CH["Bb"], 6.0, 4.0, 0.22, cutoff=750)
    pad(CH["Gm"], 10.0, 4.0, 0.24, cutoff=800)
    for t, m in ((2.0, 69), (3.0, 65), (4.0, 64), (5.5, 62), (10.0, 69), (11.0, 65), (12.0, 64), (13.0, 61)):
        bell(m, t, 0.11, pan=-0.2 if m > 64 else 0.15)
    braam(14.0, 0.75, root=38)
    pad((38, 45, 50, 53), 14.0, 4.0, 0.26, cutoff=900)
    pad(CH["Bb"], 18.0, 2.0, 0.26, cutoff=1000)
    pad(CH["A"], 20.0, 4.0, 0.28, cutoff=1200)
    for t, m in ((17.0, 74), (18.0, 69), (19.5, 65), (21.0, 64), (22.0, 61)):
        bell(m, t, 0.1, pan=0.2)
    # a heartbeat and a low pulse, building into the second card
    for b in range(8, 12):
        kick(b * BAR, 0.45)
        kick(b * BAR + 0.28, 0.25)
    for k in range(int((24.0 - 17.0) / (BEAT / 2))):
        t = 17.0 + k * BEAT / 2
        m = 38 if t < 20 else 33
        ost(m, t, 0.05 + 0.1 * (k / 14), length=0.22)
    riser(21.5, 2.5, 0.22)
    swell(24.0, 1.2, 0.25)
    braam(24.0, 1.0, root=38, bright=1.2)
    boom(24.0, 0.7)
    tinnitus(24.3, 2.7, 0.006)


def act_two():
    # the desk comes on
    pad((62, 69, 74), 27.0, 1.5, 0.09, cutoff=2600, attack=0.4, release=1.2)
    prog = [("Dm", 28, 4), ("Bb", 32, 2), ("C", 34, 2), ("Dm", 36, 4), ("Bb", 40, 2), ("A", 42, 4)]
    for name, t0, dur in prog:
        pad(CH[name], t0, dur, 0.17, cutoff=1100, attack=0.3, release=0.6)
        r = ROOT[name]
        for k in range(int(dur / (BEAT / 2))):
            t = t0 + k * BEAT / 2
            bass(r if k % 4 != 3 else r + 12, t, BEAT / 2 * 0.9, 0.19)
    for b in range(14, 23):
        t = b * BAR
        kick(t, 0.48)
        kick(t + 2 * BEAT, 0.48)
        if b >= 18:
            snare(t + BEAT, 0.22, 0.5)
            snare(t + 3 * BEAT, 0.22, 0.5)
        for s in range(16):
            hat(t + s * BEAT / 4, 0.05 if s % 2 else 0.09)
    for t, m in ((28.5, 69), (29.5, 65), (32.5, 70), (33.5, 69), (36.5, 69), (37.5, 72), (38.5, 70), (40.5, 69)):
        bell(m, t, 0.07, bright=0.8, pan=-0.3)
    # the crew works it out: a roll and a rise into the third card
    for k in range(32):
        t = 44.0 + k * (2.0 / 32)
        snare(t, 0.05 + 0.25 * (k / 32) ** 1.5, 0.4)
    riser(43.0, 3.0, 0.3)
    swell(46.0, 1.5, 0.3)
    braam(46.0, 1.05, root=38, bright=1.3)
    boom(46.0, 0.8)
    crash(46.0, 0.3)
    swell(48.0, 1.4, 0.35)


def act_three():
    prog = ["Dm", "Bb", "Gm", "A", "Dm", "Bb", "Gm", "A"]
    pattern = {"Dm": (50, 50, 53, 50, 57, 50, 55, 53), "Bb": (46, 46, 50, 46, 53, 46, 52, 50), "Gm": (43, 43, 46, 43, 50, 43, 48, 46), "A": (45, 45, 49, 45, 52, 45, 49, 52)}
    for j, name in enumerate(prog):
        t0 = 48.0 + j * BAR
        pad(CH[name], t0, BAR, 0.26 if j < 4 else 0.31, cutoff=1700 if j < 4 else 2500, attack=0.05, release=0.4)
        if j >= 4:
            # the strings an octave up
            pad(tuple(m + 12 for m in CH[name]), t0, BAR, 0.11, cutoff=3200, attack=0.1, release=0.4, width=1.0)
        r = ROOT[name]
        for k in range(8):
            bass(r if k % 2 == 0 else r + 12, t0 + k * BEAT / 2, BEAT / 2 * 0.85, 0.2)
        pat = pattern[name]
        for k in range(16):
            ost(pat[k % 8] + (12 if j >= 4 and k % 4 == 2 else 0), t0 + k * BEAT / 4, 0.115 + 0.025 * (j >= 4), length=0.16, pan=0.35 if k % 2 else -0.35)
        # trailer drums
        taiko(t0, 0.55, -0.1)
        taiko(t0 + 1.5 * BEAT, 0.38, 0.2)
        taiko(t0 + 2 * BEAT, 0.55, -0.1)
        for b in range(4):
            kick(t0 + b * BEAT, 0.45)
        snare(t0 + BEAT, 0.5)
        snare(t0 + 3 * BEAT, 0.5)
        for s in range(16):
            hat(t0 + s * BEAT / 4, 0.06 if s % 2 else 0.1, open_=(s % 4 == 2))
    # the lead over the second half
    for t, m, d in ((56.0, 74, 2), (58.0, 77, 2), (60.0, 76, 2), (62.0, 73, 2)):
        pad((m,), t, d, 0.1, cutoff=4200, attack=0.15, release=0.5, width=0.4)
    for k in range(16):
        snare(63.0 + k / 16, 0.12 + 0.35 * (k / 16) ** 2, 0.5)
    riser(61.0, 3.0, 0.32)
    swell(64.0, 1.5, 0.35)
    # the end of the night
    braam(64.0, 1.1, root=38, bright=1.4, dur=4.5)
    boom(64.0, 0.8, 3.5)
    crash(64.0, 0.4)
    taiko(64.0, 1.0)


def act_four():
    pad(CH["Dm"], 66.0, 4.0, 0.12, cutoff=650, attack=1.0, release=1.5)
    pad(CH["Bb"], 70.0, 2.5, 0.12, cutoff=650, attack=0.8, release=1.2)
    for t, m in ((66.6, 62), (67.6, 65), (68.6, 69), (69.6, 67), (70.6, 65), (71.6, 64)):
        felt_piano(m, t, 0.16, pan=0.1)
    swell(72.85, 1.3, 0.3)
    boom(72.85, 0.9, 4.0)
    braam(72.85, 0.55, root=38, bright=0.7, dur=4.0)
    pad(CH["Dm9"], 72.85, 11.0, 0.16, cutoff=1500, attack=0.4, release=2.0, width=1.0)
    pad((38,), 72.85, 11.0, 0.1, cutoff=300, attack=0.4, release=2.0)
    for t, m in ((74.5, 69), (75.5, 65), (76.5, 64), (78.1, 62)):
        felt_piano(m, t, 0.14, pan=-0.1)
        bell(m + 12, t, 0.025, bright=0.6)


def design():
    clips = EDL["clips"]
    for c in clips:
        if c.get("in") == "power":
            power_on(c["at"], 0.5)
        elif c.get("in") == "switch":
            static_burst(c["at"], 0.18, 0.18)
        elif c.get("in") == "flash":
            static_burst(c["at"], 0.22, 0.25)
    # the street in the rain
    rain(0.6, 5.6, 0.07)
    # far off, then the strike the street camera catches at 4.5 s
    thunder(1.4, 0.16)
    thunder(4.5, 0.42)
    n = ix(0.4)
    crack = bp(noise(n), 900, 9000) * np.exp(-tt(n) / 0.05)
    place(sfx, declick(crack, 1), 4.5, 0.3, -0.2)
    place(verb, crack, 4.5, 0.35, -0.2)
    # the wall clock
    for k in range(1, 24):
        tick(float(k), 0.05, tock=bool(k % 2))
    # radio
    for r in EDL["radio"]:
        squelch(r["at"], 0.22, True)
        ca = r.get("clearAt")
        radio_chatter(r["at"] + 0.06, r["dur"] - 0.1, 0.05, None if ca is None else ca)
        if ca:
            decode_chirp(r["at"] + ca, 0.05)
        squelch(r["at"] + r["dur"] - 0.05, 0.18, False)
    # the desk: tags lock on, doors lock down, the police are called
    hum(27.0, 8.5, 0.02)
    ui_beep(29.0, 0.08)
    ui_beep(29.7, 0.05, 990, 1320)
    for t in (29.7, 29.85, 30.4, 30.55, 31.1, 31.25):
        lock_clunk(t, 0.22, pan=rng.uniform(-0.6, 0.6))
    ui_beep(31.1, 0.08)
    squelch(36.2, 0.16, True)
    hum(35.5, 2.5, 0.02)
    hum(42.0, 4.0, 0.02)
    alarm(43.8, 2.2, 0.06)
    squelch(44.7, 0.18, True)
    # the night goes loud
    bang(48.0, 0.5)
    vault_door(49.9, 0.45)
    siren(55.6, 6.6, 0.06, pan=-0.3)
    siren(57.2, 5.0, 0.045, period=3.6, pan=0.35)
    alarm(62.0, 2.0, 0.035)
    # the morning
    paper_slap(66.0, 0.5)
    rain(72.4, 13.6, 0.045)
    power_on(72.85, 0.35)
    for k in range(79, 85):
        tick(float(k), 0.03, tock=bool(k % 2))


# ------------------------------------------------------------------ mixing

def impulse(rt60, length, pre, damp):
    n = ix(length)
    t = tt(n)
    ir = np.zeros((2, n))
    for ch in range(2):
        w = rng.standard_normal(n)
        lo = lp(w, 700)
        mid = bp(w, 700, 3500)
        hi = hp(w, 3500)
        dec = lambda rt: np.exp(-6.91 * t / rt)
        ir[ch] = lo * dec(rt60 * 1.15) + mid * dec(rt60 * 0.85) + hi * dec(rt60 * damp)
        ir[ch, : ix(pre)] = 0
    ir /= np.sqrt((ir**2).sum(axis=1, keepdims=True))
    return ir


def limiter(x, ceiling=0.89, release=0.08):
    peak = np.max(np.abs(x), axis=0)
    # look ahead 2 ms: the gain falls before the peak arrives
    la = ix(0.002)
    peak = np.maximum.reduce([np.roll(peak, -k) for k in range(0, la, 8)])
    g = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    # smooth the recovery
    a = math.exp(-1 / (release * SR))
    g = sg.lfilter([1 - a], [1, -a], g[::-1])[::-1]
    g = np.minimum(g, np.minimum(1.0, ceiling / np.maximum(peak, 1e-9)) + 0.0)
    return x * g


def main():
    act_one()
    act_two()
    act_three()
    act_four()
    design()
    hall = impulse(2.9, 4.5, 0.03, 0.4)
    small = impulse(0.7, 1.2, 0.008, 0.6)
    wet_h = np.vstack([sg.fftconvolve(verb[c], hall[c])[:N] for c in range(2)])
    wet_r = np.vstack([sg.fftconvolve(room[c], small[c])[:N] for c in range(2)])
    mix = music + sfx + 0.55 * wet_h + 0.4 * wet_r
    mix = hp(mix, 30, 2)
    # a low shelf: a little less below 80 Hz, so the picture of the mix survives phone speakers
    low = lp(mix, 80, 2)
    mix = mix - 0.35 * low
    # gentle glue, then a ceiling just under full scale
    mix = np.tanh(mix * 0.9) / 0.9
    mix = limiter(mix, 0.89)
    end = ix(LENGTH)
    mix = mix[:, :end]
    mix[:, -ix(0.05):] *= np.linspace(1, 0, ix(0.05))
    pcm = np.clip(mix.T, -1, 1)
    ints = (pcm * (2**23 - 1)).astype(np.int32)
    raw = np.zeros((ints.shape[0], 2, 3), np.uint8)
    for b in range(3):
        raw[:, :, b] = (ints >> (8 * b)) & 0xFF
    path = os.path.join(HERE, "out", "score.wav")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(SR)
        w.writeframes(raw.tobytes())
    rms = 20 * math.log10(np.sqrt(np.mean(mix**2)) + 1e-12)
    print(f"wrote {path}: {mix.shape[1] / SR:.1f}s, peak {20 * math.log10(np.max(np.abs(mix)) + 1e-12):.1f} dBFS, rms {rms:.1f} dBFS")


if __name__ == "__main__":
    main()
