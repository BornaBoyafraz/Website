"""Makes the apartment's sounds from nothing: no recordings, no downloads, numpy only.

    blender.nosync/bin/python tools/sounds.py

Every sound is built the way a foley artist would think about it: what touches
what, for how long, and what rings afterwards. Impacts are a short contact force
(a soft heel presses for ~6 ms, glass on metal for under 1 ms) driving the few
modes of the things struck (floor, door leaf, lock case, mug, carafe), so the
softness of the contact decides the brightness. Friction is a dust of tiny
grains through the same modes. Liquids are bubbles (Minnaert resonances, each a
damped sine rising slightly in pitch) and stream noise. Everything indoors then
goes through a small furnished bedroom: early reflections at 3-12 ms and a tail
of about 0.35 s RT60 whose highs die first, mixed at 10-25 % wet.

Writes public/scene/sound/*.wav, 16-bit mono, 32 kHz:
  lever         the casement handle turned 90 degrees, the multipoint lock letting go
  swing         the sash coming off its seal
  shut          the sash into its seal, the handle turned down
  door-open     an interior door's lever pressed, the latch drawn, the leaf swinging
  door-close    the leaf swinging to, the latch home, a light door in its frame
  step-wood-1..4  socks on oak: heel, then the forefoot rolling down
  step-tile-1..4  the same on stone tiles
  land          both feet landing on the oak from a small jump
  chair         an office chair rolled back about 30 cm on oak
  sit           sitting down on it
  sip           one careful sip of hot coffee
  cup-down      a full mug set on the desk
  cup-up        lifting it
  pour          coffee from a glass carafe into a mug, the mug ringing higher as it fills
  carafe-down   the carafe back on the warming plate

and, for outside, *.m4a (AAC, made with macOS's afconvert). The first seven are loops that
components/scene/ambience.ts mixes live; they are circular by construction, so they have no
seam, and carry a little of themselves before and after for the coder's padding:
  wind          what moving air does at two ears: a deep, uneven push, a faint howl off the towers
  rush          the air at speed: a tearing roar, its top opened up by the player as you go faster
  traffic       downtown from the pavement: dozens of cars between buildings, nobody in particular
  tyres         one car's tyres on asphalt at 12 m/s
  engine        one car's engine pulling at 1800 rpm
  streetcar     a low-floor streetcar on rails in the road
  rain          heavy rain on a street
and what a street does now and then, with the echo of the buildings in it:
  gong          a streetcar's gong, two strokes
  horn          a car's horn a few blocks away
  squeal        brakes at the end of a stop
  hiss          a bus or a truck letting its air brakes go
"""
import os, subprocess, sys, tempfile, wave

import numpy as np

RATE = 32000
ROOT = os.path.normpath(os.path.dirname(os.path.abspath(__file__)) + "/../..")
OUT = ROOT + "/public/scene/sound"
rng = np.random.default_rng(1)


def seed(k):
    global rng
    rng = np.random.default_rng(k)


# ---------------------------------------------------------------- basics

def n_(s):
    return int(round(s * RATE))


def tt(s):
    return np.arange(n_(s)) / RATE


def silence(s):
    return np.zeros(n_(s))


def peak(x):
    return float(np.abs(x).max()) + 1e-12


def norm(x):
    return x / peak(x)


def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def ad(t, attack, decay):
    """Rise over `attack`, then die away with time constant `decay`."""
    rise = np.sin(0.5 * np.pi * np.clip(t / max(attack, 1e-5), 0, 1)) ** 2
    return rise * np.exp(-np.maximum(t - attack, 0) / decay)


def bell(n, power=2.0):
    return np.sin(np.pi * np.linspace(0, 1, n)) ** power


def place(out, x, at, gain=1.0):
    i = n_(at)
    if i >= len(out):
        return
    m = min(len(x), len(out) - i)
    out[i : i + m] += gain * x[:m]


def add(*xs):
    """Sum layers of different lengths."""
    out = np.zeros(max(len(x) for x in xs))
    for x in xs:
        out[: len(x)] += x
    return out


def fftconv(a, b):
    n = len(a) + len(b) - 1
    N = 1 << (n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(a, N) * np.fft.rfft(b, N), N)[:n]


# ---------------------------------------------------------------- noise and filters

def white(n):
    return rng.standard_normal(n)


def colored(n, power):
    """1 = pink, 2 = brown."""
    X = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / RATE)
    f[0] = np.inf
    x = np.fft.irfft(X / f ** (power / 2), n)
    return x / (np.std(x) + 1e-12)


def eq(x, gain, pad=4096):
    """Zero-phase filter by a magnitude response gain(f)."""
    n = len(x)
    N = 1 << (n + pad - 1).bit_length()
    f = np.fft.rfftfreq(N, 1 / RATE)
    return np.fft.irfft(np.fft.rfft(x, N) * gain(f), N)[:n]


def butter(f, lo=None, hi=None, order=2):
    g = np.ones_like(f, dtype=float)
    if lo is not None:
        g = g / np.sqrt(1 + (lo / np.maximum(f, 1e-6)) ** (2 * order))
    if hi is not None:
        g = g / np.sqrt(1 + (f / hi) ** (2 * order))
    return g


def lorentz(f, fc, q):
    return 1 / (1 + (q * (f / np.maximum(fc, 1) - fc / np.maximum(f, 1e-3))) ** 2)


def reson(f, fc, q, db):
    return 1 + (10 ** (db / 20) - 1) * lorentz(f, fc, q)


def band(x, lo=None, hi=None, order=2):
    return eq(x, lambda f: butter(f, lo, hi, order))


def wander(n, step, depth):
    """A slow random drift around 1: hands, wind and traffic are never steady."""
    k = n // max(n_(step), 1) + 4
    x = np.interp(np.arange(n), np.arange(k) * n_(step), rng.standard_normal(k))
    w = np.hanning(max(n_(step), 3))
    x = np.convolve(x, w / w.sum(), mode="same")
    x -= x.mean()
    return 1 + depth * x / (np.abs(x).max() + 1e-9)


def stft_shape(x, gain, nfft=1024, hop=256):
    """Filter that changes with time: gain(times, freqs) -> (frames, bins)."""
    w = np.hanning(nfft + 1)[:-1]
    pad = nfft
    xp = np.concatenate([np.zeros(pad), x, np.zeros(pad + nfft)])
    nfr = (len(xp) - nfft) // hop + 1
    idx = hop * np.arange(nfr)[:, None] + np.arange(nfft)[None, :]
    S = np.fft.rfft(xp[idx] * w, axis=1)
    times = (hop * np.arange(nfr) + nfft / 2 - pad) / RATE
    freqs = np.fft.rfftfreq(nfft, 1 / RATE)
    y = np.fft.irfft(S * gain(times, freqs), nfft, axis=1) * w
    out = np.zeros(len(xp))
    wsum = np.zeros(len(xp))
    for i in range(nfr):
        out[i * hop : i * hop + nfft] += y[i]
        wsum[i * hop : i * hop + nfft] += w * w
    return out[pad : pad + len(x)] / np.maximum(wsum[pad : pad + len(x)], 1e-9)


def dcblock(x, fc=22.0):
    r = np.exp(-2 * np.pi * fc / RATE)
    ys = [0.0] * len(x)
    px = py = 0.0
    for i, v in enumerate(x.tolist()):
        py = v - px + r * py
        px = v
        ys[i] = py
    return np.array(ys)


# ---------------------------------------------------------------- physical pieces

def modes(freqs, decays, gains, seconds=None, detune=0.0):
    """What a struck thing rings with: damped sines, its impulse response."""
    if seconds is None:
        seconds = min(max(decays) * 8, 2.0)
    t = tt(seconds)
    ir = np.zeros(len(t))
    for f, d, g in zip(freqs, decays, gains):
        f = f * (1 + detune * rng.standard_normal())
        if f < RATE * 0.45:
            ir += g * np.exp(-t / d) * np.sin(2 * np.pi * f * t)
    return ir


def force(contact, skew=0.4, rough=0.0):
    """A contact force of unit momentum lasting `contact` seconds (rising faster than it falls)."""
    n = max(int(round(contact * RATE)), 2)
    u = (np.arange(n) + 0.5) / n
    ph = np.where(u < skew, 0.5 * u / skew, 0.5 + 0.5 * (u - skew) / (1 - skew))
    f = np.sin(np.pi * ph) ** 2
    if rough:
        f = np.maximum(f * (1 + rough * rng.standard_normal(n)), 0)
    return f / f.sum()


def hit(ir, contact, amp=1.0, skew=0.4, rough=0.0):
    return amp * fftconv(force(contact, skew, rough), ir)


def sparks(rate, sigma=0.8):
    """Tiny random impulses at `rate` per second (an array, one value a sample): friction's grains."""
    rate = np.asarray(rate, dtype=float)
    on = rng.random(len(rate)) < rate / RATE
    x = np.zeros(len(rate))
    k = int(on.sum())
    x[on] = rng.lognormal(0, sigma, k) * rng.choice([-1.0, 1.0], k)
    return x


def rub(speed, density, ir, hiss=0.3, lo=900, hi=6000):
    """Something sliding: grains through what rings, and a little hiss, following the speed."""
    n = len(speed)
    g = fftconv(sparks(density * speed), ir)[:n]
    h = band(white(n), lo, hi) * speed
    return norm(g) + hiss * norm(h)


def stickslip(seconds, r0, r1, jitter=0.05):
    """A hinge or mechanism catching and letting go: pulses at a gliding rate."""
    n = n_(seconds)
    k = np.linspace(0, 1, n)
    rate = r0 * (r1 / r0) ** k * wander(n, 0.012, jitter)
    phase = np.cumsum(rate) / RATE
    idx = np.nonzero(np.diff(np.floor(phase)) > 0)[0] + 1
    x = np.zeros(n)
    x[idx] = rng.uniform(0.6, 1.0, len(idx))
    return x


def bubble(radius, chirp=0.1, amp=1.0):
    """A bubble in water rings at 3.26/r Hz and rises a little in pitch as it dies (van den Doel)."""
    f0 = 3.26 / radius
    d = 0.043 * f0 + 0.0014 * f0**1.5
    t = tt(min(6 / d, 0.09))
    f = f0 * (1 + chirp * d * t)
    return amp * np.sin(2 * np.pi * np.cumsum(f) / RATE) * np.exp(-d * t)


# ---------------------------------------------------------------- the room

def rt60(f):
    """A small furnished bedroom: bed, curtains, a rug; the highs die first."""
    pts = [(31, 0.46), (125, 0.42), (250, 0.39), (500, 0.36), (1000, 0.35), (2000, 0.31), (4000, 0.25), (8000, 0.17), (16000, 0.11)]
    lf = np.log([p[0] for p in pts])
    return np.interp(np.log(np.maximum(f, 20)), lf, [p[1] for p in pts])


def room_ir(seconds=0.6):
    global rng
    keep = rng  # the room is the same whichever sound asks for it first
    seed(9001)
    n = n_(seconds)
    t = tt(seconds)
    early = np.zeros(n)
    # the desk, the floor, the near wall, the window, the ceiling...: 3 to 12 ms
    for tau, g in [(0.0031, 0.55), (0.0039, -0.42), (0.0048, 0.4), (0.0057, 0.33), (0.0066, -0.3), (0.0075, 0.28),
                   (0.0083, -0.24), (0.0094, 0.22), (0.0103, 0.19), (0.0112, -0.17), (0.0119, 0.15)]:
        early[n_(tau * (1 + 0.03 * rng.standard_normal()))] += g
    early = eq(early, lambda f: butter(f, None, 6500, 1))
    tail = stft_shape(white(n), lambda ts, fs: np.exp(-6.91 * np.maximum(ts, 0)[:, None] / rt60(fs)[None, :]))
    tail *= np.clip((t - 0.005) / 0.009, 0, 1) ** 2
    tail *= np.sqrt(1.8 * np.sum(early**2) / np.sum(tail**2))
    ir = early + tail
    rng = keep
    return ir / np.sqrt(np.sum(ir**2))


ROOM = None


def roomy(x, wet):
    """The dry sound and its room (a unit-energy impulse response), `wet` of the way."""
    global ROOM
    if ROOM is None:
        ROOM = room_ir()
    y = fftconv(x, ROOM)
    d = np.concatenate([x, np.zeros(len(ROOM) - 1)])
    return (1 - wet) * d + wet * y


def far(x, corner=7000):
    """A few metres of air: the very top softens."""
    return eq(x, lambda f: 1 / np.sqrt(1 + (f / corner) ** 2))


# ---------------------------------------------------------------- what rings

def gear_ir():  # the handle's gearbox and the espagnolette bar
    return modes([2100, 3350, 4700, 6200], [0.0025, 0.002, 0.0016, 0.0012], [1, 0.8, 0.6, 0.4], detune=0.02)


def lock_click(base, contact=0.0003, dull=0.55):
    """A locking cam leaving (or meeting) its keeper: a small, dull metal click in a heavy frame."""
    metal = modes([base, base * 1.53, base * 2.29, base * 3.37, base * 4.6], [0.009, 0.0065, 0.0045, 0.003, 0.002],
                  [1, 0.7, 0.45, 0.28, 0.15], detune=0.02)
    frame = modes([205, 330, 520], [0.022, 0.016, 0.01], [1, 0.7, 0.5], detune=0.04)
    tick = band(white(n_(0.004)), 2500, 10000) * np.exp(-tt(0.004) / 0.0005)
    return add(norm(hit(metal, contact)), dull * norm(hit(frame, contact * 6)), 0.2 * norm(tick))


def detent():
    return norm(hit(modes([2650, 4150, 6350], [0.004, 0.003, 0.002], [1, 0.6, 0.35], detune=0.02), 0.0002))


def lock_ir():  # an interior door's mortice latch: a small steel case
    return modes([1260, 2120, 3340, 4760, 6100], [0.007, 0.0055, 0.004, 0.0028, 0.002], [1, 0.75, 0.55, 0.35, 0.2], detune=0.02)


def door_ir():  # a light hollow-core door leaf
    return modes([84, 131, 198, 290, 415, 610, 880], [0.045, 0.036, 0.028, 0.02, 0.014, 0.01, 0.007],
                  [1, 0.85, 0.75, 0.6, 0.45, 0.3, 0.2], detune=0.02)


def latch(contact=0.0003, body=0.35):
    return add(norm(hit(lock_ir(), contact)), body * norm(hit(door_ir(), 0.002)))


def floor_ir(scale=1.0, long=1.0):  # oak boards floating on a concrete slab: the floor's body
    f = np.array([80, 116, 155, 202, 260, 335]) * scale
    d = np.array([0.035, 0.028, 0.022, 0.017, 0.013, 0.01]) * long
    return modes(f, d, [0.6, 1, 0.9, 0.7, 0.5, 0.35], detune=0.05)


def knock_ir():  # the oak itself
    return modes([430, 690, 985, 1360, 1900], [0.012, 0.009, 0.0065, 0.0048, 0.0032], [1, 0.8, 0.6, 0.4, 0.22], detune=0.06)


def tile_ir():  # a porcelain tile bonded to a slab: high, very short
    return modes([1650, 2480, 3350, 4700, 6150, 7900], [0.004, 0.0032, 0.0025, 0.0018, 0.0013, 0.001],
                 [1, 0.85, 0.65, 0.45, 0.3, 0.2], detune=0.08)


def desk_ir():  # a solid wood desk top
    return modes([180, 262, 390, 560, 820, 1150], [0.035, 0.028, 0.02, 0.014, 0.01, 0.007], [0.6, 0.8, 0.7, 0.6, 0.5, 0.35], detune=0.03)


def mug_ir():  # a ceramic mug full of coffee: the liquid lowers and damps its ring
    return modes([1610, 1628, 4050, 7100], [0.045, 0.042, 0.022, 0.01], [1, 0.8, 0.45, 0.15], detune=0.01)


# ---------------------------------------------------------------- the window

def lever():
    seed(11)
    out = silence(0.4)
    T = 0.2
    speed = bell(n_(T), 1.5)
    out_rub = rub(speed, 2200, gear_ir(), hiss=0.35, lo=900, hi=5000)
    place(out, norm(out_rub), 0.004, 0.32)
    place(out, norm(band(white(n_(T)), 250, 900) * speed), 0.004, 0.04)  # the grease in the gearbox
    # three cams of the multipoint lock coming off their keepers, within 70 ms
    for at, base, g in [(0.098, 1480, 1.0), (0.126, 1390, 0.6), (0.163, 1560, 0.8)]:
        place(out, lock_click(base), at, g)
    place(out, detent(), 0.198, 0.28)  # the handle reaching 90 degrees
    return roomy(out, 0.2)


def swing():
    seed(21)
    inside = silence(1.1)
    # the gasket peeling off the frame, a few tiny ticks...
    peel = fftconv(sparks(np.full(n_(0.03), 420.0)), modes([1800, 2900, 4300], [0.0015, 0.0012, 0.001], [1, 0.7, 0.4]))
    place(inside, norm(peel), 0.006, 0.05)
    # ...then the seal lets go: a soft low pop as the pressure evens out, air rushing into the gap
    pop = hit(modes([105, 172, 260], [0.045, 0.028, 0.016], [1, 0.55, 0.3], detune=0.02), 0.014, skew=0.6)
    place(inside, norm(pop), 0.032, 0.6)
    air = band(white(n_(0.25)), 120, 1100, 2) * ad(tt(0.25), 0.006, 0.055)
    place(inside, norm(air), 0.032, 0.3)
    # the friction stay as the sash swings: next to nothing
    m = n_(0.8)
    place(inside, norm(band(white(m), 700, 2600) * bell(m) * wander(m, 0.08, 0.4)), 0.12, 0.025)
    # (the city coming in through the widening gap is the live one: see ambience.ts)
    return roomy(inside, 0.2)


def shut():
    seed(31)
    inside = silence(1.2)
    place(inside, norm(band(white(n_(0.45)), 70, 450, 2) * np.linspace(0, 1, n_(0.45)) ** 2.5), 0.0, 0.1)  # air pushed ahead
    # the sash, a heavy glazed unit, meeting its rubber seal: soft and low
    at = 0.43
    thud = hit(modes([92, 148, 236, 405, 640], [0.03, 0.022, 0.015, 0.01, 0.007], [1, 0.75, 0.5, 0.32, 0.18], detune=0.02),
               0.011, skew=0.55, rough=0.05)
    place(inside, norm(thud), at, 1.0)
    tock = hit(modes([310, 520, 780, 1150], [0.012, 0.009, 0.006, 0.004], [1, 0.8, 0.5, 0.3], detune=0.03), 0.0025, rough=0.1)
    place(inside, norm(tock), at + 0.004, 0.4)  # the sash frame reaching its stops through the squashed seal
    place(inside, norm(hit(modes([1780, 1795, 2950, 4400], [0.03, 0.028, 0.016, 0.009], [1, 0.8, 0.5, 0.25]), 0.0016)), at + 0.002, 0.04)
    place(inside, norm(band(white(n_(0.08)), 90, 700) * ad(tt(0.08), 0.002, 0.018)), at - 0.002, 0.28)
    # the handle turned down: a little friction, the lock engaging, the detent
    speed = bell(n_(0.17), 1.5)
    place(inside, norm(rub(speed, 2000, gear_ir(), hiss=0.35, lo=900, hi=5000)), 0.63, 0.2)
    place(inside, lock_click(1430), 0.722, 0.7)
    place(inside, lock_click(1510), 0.768, 0.55)
    place(inside, detent(), 0.795, 0.25)
    return roomy(inside, 0.2)


# ---------------------------------------------------------------- the bedroom door

def door_open():
    seed(41)
    out = silence(1.3)
    # the lever pressed: its spring winding, the latch tongue sliding in, bottoming
    speed = bell(n_(0.08), 1.0)
    place(out, norm(fftconv(sparks(1600 * speed), lock_ir())[: len(speed)]), 0.012, 0.12)
    place(out, latch(0.0004, 0.2), 0.014, 0.28)
    place(out, latch(0.0003, 0.4), 0.085, 0.55)
    # the leaf coming off its stop, and the air it moves
    place(out, norm(hit(door_ir(), 0.004)), 0.16, 0.16)
    m = n_(0.9)
    sp = np.sin(np.pi * np.clip(np.linspace(0, 1.1, m), 0, 1)) ** 2
    place(out, norm(band(white(m), 50, 420, 2) * sp * wander(m, 0.1, 0.25)), 0.17, 0.2)
    # a hinge that could use a drop of oil, barely
    m = n_(0.09)
    sq = fftconv(stickslip(0.09, 360, 470, 0.04), modes([1150, 2280, 3500, 4900], [0.004, 0.003, 0.0022, 0.0016], [1, 0.6, 0.4, 0.2]))[:m]
    place(out, norm(sq * bell(m, 1.5)), 0.27, 0.045)
    # the lever let go: the tongue springs back out against its stop
    place(out, latch(0.00025, 0.3), 0.42, 0.85)
    place(out, norm(hit(lock_ir(), 0.0003)), 0.433, 0.12)
    return far(roomy(out, 0.25))


def door_close():
    seed(51)
    out = silence(1.15)
    tc = 0.6
    m = n_(tc)
    k = np.linspace(0, 1, m)
    sp = smooth(k * 1.6) * (1 - 0.3 * k)  # pushed, then coasting
    place(out, norm(band(white(m), 50, 450, 2) * sp * wander(m, 0.1, 0.2)), 0.0, 0.2)
    place(out, norm(band(white(n_(0.1)), 150, 1400) * np.linspace(0, 1, n_(0.1)) ** 3), tc - 0.1, 0.1)  # the gap closing
    # the latch's bevel meets the strike plate and rides over it
    place(out, norm(hit(lock_ir(), 0.0003)), tc - 0.022, 0.32)
    place(out, norm(fftconv(sparks(np.full(n_(0.018), 2500.0)), lock_ir())[: n_(0.018)]), tc - 0.02, 0.16)
    # the leaf against the stop: a light door, a dull wooden thud
    place(out, norm(hit(door_ir(), 0.0035, rough=0.1)), tc, 1.0)
    place(out, norm(hit(modes([540, 890, 1380, 2100], [0.014, 0.009, 0.006, 0.004], [1, 0.7, 0.45, 0.25], detune=0.03), 0.0012)), tc + 0.0005, 0.55)
    place(out, norm(band(white(n_(0.06)), 100, 900) * ad(tt(0.06), 0.002, 0.014)), tc, 0.22)
    # the tongue snapping into the strike, the leaf settling back onto it
    place(out, latch(0.00025, 0.2), tc + 0.006, 0.7)
    place(out, norm(hit(door_ir(), 0.006)), tc + 0.045, 0.1)
    place(out, norm(hit(lock_ir(), 0.0004)), tc + 0.047, 0.08)
    return far(roomy(out, 0.25))


# ---------------------------------------------------------------- the glass doors of a project's building

def sliding(seconds, opening):
    """Two heavy sheets of glass on rollers, drawn by a belt: a soft motor that spins up, a smooth run, a soft stop."""
    out = silence(seconds + 0.45)
    m = n_(seconds)
    k = np.linspace(0, 1, m)
    speed = smooth(k * 3.2) * (1 - smooth((k - 0.62) * 2.9) * 0.93)  # off quickly, then creeping up to its stop
    # the motor and its belt: a low hum that follows the speed, never quite even
    turn = 34 + 78 * speed * wander(m, 0.12, 0.02)
    phase = 2 * np.pi * np.cumsum(turn) / RATE
    hum = sum(g * np.sin(h * phase + p) for h, g, p in [(1, 0.5, 0.0), (2, 1.0, 1.1), (3, 0.42, 2.0), (4, 0.5, 0.4), (6, 0.2, 2.7), (8, 0.12, 1.9)])
    place(out, norm(hum * (0.15 + speed) * wander(m, 0.05, 0.12)), 0.0, 0.12)
    # the rollers on their rail, and the brush seals sweeping the frame
    place(out, norm(rub(speed, 900, gear_ir(), hiss=0.5, lo=500, hi=3200)), 0.0, 0.16)
    place(out, norm(band(white(m), 1400, 5200, 2) * speed**1.5 * wander(m, 0.07, 0.35)), 0.0, 0.07)
    place(out, norm(band(white(m), 60, 520, 2) * speed * wander(m, 0.1, 0.3)), 0.0, 0.3)  # the air they move
    end = seconds * 0.97
    if opening:
        # the rubber edges letting go of each other, and the carriages touching their buffers
        place(out, norm(band(white(n_(0.07)), 250, 1800, 2) * ad(tt(0.07), 0.003, 0.016)), 0.015, 0.16)
        place(out, norm(hit(modes([118, 205, 360], [0.03, 0.018, 0.01], [1, 0.5, 0.3], detune=0.02), 0.012, skew=0.6)), end, 0.22)
    else:
        # glass edge to glass edge, through rubber: soft, low, heavy
        place(out, norm(hit(modes([86, 141, 233, 410], [0.05, 0.034, 0.02, 0.011], [1, 0.7, 0.4, 0.2], detune=0.02), 0.012, skew=0.6)), end, 0.6)
        place(out, norm(hit(modes([1270, 2140, 3380], [0.016, 0.011, 0.007], [1, 0.6, 0.35], detune=0.02), 0.0012)), end + 0.002, 0.05)
    return far(roomy(out, 0.3), 8000)


def gate_open():
    seed(61)
    return sliding(1.15, True)


def gate_close():
    seed(62)
    return sliding(1.35, False)


# ---------------------------------------------------------------- feet

def step(sd, surface, gap, toe, scuff):
    """Heel down (~5 ms of soft contact), then the forefoot rolling down `gap` later, softer."""
    seed(sd)
    T = 0.36
    body, knock, thp, grit, slide = (silence(T) for _ in range(5))
    heel_at = 0.004
    for at, amp, contact in [(heel_at, 1.0, rng.uniform(0.005, 0.0068)), (heel_at + gap, toe, rng.uniform(0.008, 0.011))]:
        amp *= rng.uniform(0.92, 1.08)
        m = n_(0.04)
        place(thp, band(white(m), 150, 2400) * ad(tt(0.04), contact * 0.5, contact * 0.9), at, amp)  # sock and skin
        if surface == "wood":
            place(body, hit(floor_ir(rng.uniform(0.95, 1.05)), contact, rough=0.08), at, amp)
            place(knock, hit(knock_ir(), contact * 0.4, rough=0.1), at, amp * (1.0 if at == heel_at else 1.5))
        else:
            # a stiff floor: no body, only a short dead 'tp', and the tile's bright tap from the harder core of the contact
            place(body, band(white(n_(0.03)), 70, 520, 2) * ad(tt(0.03), 0.0015, 0.006), at, amp)
            place(knock, hit(tile_ir(), rng.uniform(0.0007, 0.001), rough=0.15), at, amp * (1.0 if at == heel_at else 1.3))
            g = fftconv(sparks(np.full(n_(0.022), 260.0)), modes([5200, 7300, 9800], [0.0006, 0.0005, 0.0004], [1, 0.7, 0.5]))
            place(grit, g, at + 0.001, amp)  # grit under the sole
    # the sole sliding a little as the foot pushes off
    m = n_(0.05)
    push = norm(band(white(m), 1500, 6500) * bell(m, 2))
    if surface != "wood":
        push = push + 0.8 * norm(fftconv(sparks(np.full(m, 300.0)), modes([4800, 7100], [0.0006, 0.0004], [1, 0.6]))[:m] * bell(m, 1))
    place(slide, push, heel_at + gap + 0.02, scuff)
    if surface == "wood":
        out = norm(body) + 0.6 * norm(knock) + 0.28 * norm(thp) + 0.06 * slide
    else:
        out = 0.55 * norm(body) + 1.0 * norm(knock) + 0.35 * norm(thp) + 0.12 * norm(grit) + 0.07 * slide
    return roomy(out, 0.18)


def land():
    seed(61)
    T = 0.6
    body, knock, thp = (silence(T) for _ in range(3))
    # balls of both feet, then the heels coming down as the knees give
    for at, amp, contact in [(0.006, 0.75, 0.010), (0.019, 0.7, 0.011), (0.052, 1.0, 0.017), (0.062, 0.9, 0.016)]:
        place(body, hit(floor_ir(rng.uniform(0.94, 1.0), 1.35), contact, skew=0.45, rough=0.06), at, amp)
        place(knock, hit(knock_ir(), contact * 0.35, rough=0.1), at, amp)
        place(thp, band(white(n_(0.06)), 100, 1800) * ad(tt(0.06), contact * 0.5, contact * 1.2), at, amp)
    m = n_(0.16)  # trousers and the floor's give
    cloth = fftconv(sparks(np.full(m, 900.0)), modes([2600, 4100, 6200], [0.0008, 0.0006, 0.0005], [1, 0.8, 0.6]))[:m]
    cloth = norm(cloth + 0.5 * norm(band(white(m), 1500, 7000))) * ad(np.arange(m) / RATE, 0.03, 0.05)
    out = norm(body) + 0.6 * norm(knock) + 0.3 * norm(thp)
    place(out, cloth, 0.0, 0.04)
    return roomy(out, 0.2)


# ---------------------------------------------------------------- the chair

def chair():
    seed(71)
    T = 1.05
    n = n_(T)
    t = tt(T)
    v = smooth(t / 0.16) * (1 - smooth((t - 0.25) / 0.62))  # pushed back with the legs, rolling, slowing to a stop
    v *= 0.3 / (v.sum() / RATE)  # 30 cm in all
    x = np.cumsum(v) / RATE
    s = v / v.max()
    roll = np.zeros(n)
    wheel = modes([520, 860, 1300, 1900], [0.003, 0.0025, 0.002, 0.0015], [1, 0.8, 0.5, 0.3], detune=0.05)
    for c in range(5):  # five twin castors, each a little different
        circ = 0.157 * (1 + 0.02 * rng.standard_normal())
        ph = 2 * np.pi * x / circ + rng.uniform(0, 6.28)
        am = 1 + 0.25 * np.sin(ph) + 0.12 * np.sin(2 * ph + rng.uniform(0, 6.28))
        grains = fftconv(sparks(2400 * s * am, 0.6), wheel)[:n]  # the tread over the grain of the oak
        roll += norm(grains) + 0.25 * white(n) * s * am / 3
    roll = stft_shape(roll, lambda ts, fs: np.interp(ts, t, s)[:, None] ** 0.8 *
                      butter(fs[None, :], 90, 450 + 650 * np.interp(ts, t, s)[:, None] ** 0.5, 2))
    rumble = fftconv(band(roll, None, 400), floor_ir(1.0, 0.8))[:n]
    # each wheel crossing the joints between the boards
    seams = np.zeros(n)
    for c in range(5):
        k = np.floor((x + rng.uniform(0, 0.14)) / 0.14)
        for i in np.nonzero(np.diff(k) > 0)[0]:
            for dt in (0.0, rng.uniform(0.002, 0.005)):  # the twin wheels, one after the other
                ir = floor_ir()
                place(ir, knock_ir(), 0, 0.5)
                place(seams, hit(ir, 0.002, rough=0.1), i / RATE + dt, s[i] * rng.uniform(0.5, 1.0))
    rattle = fftconv(sparks(45 * s), modes([1800, 2650, 3700], [0.002, 0.0015, 0.001], [1, 0.7, 0.4], detune=0.05))[:n]
    # at the start the castors swing round to follow, scuffing sideways
    m = n_(0.15)
    swivel = rub(bell(m, 1.2), 1800, modes([900, 1500, 2300], [0.004, 0.003, 0.002], [1, 0.6, 0.4]), hiss=0.6, lo=300, hi=2600)
    out = norm(roll) + 0.75 * norm(rumble) + 0.3 * norm(seams) + 0.06 * norm(rattle)
    place(out, norm(swivel), 0.0, 0.22)
    return roomy(out, 0.18)


def sit():
    seed(81)
    out = silence(0.95)
    at = 0.06
    # the foam and fabric of the seat pressed, air squeezed out through the weave
    m = n_(0.32)
    foam = eq(white(m), lambda f: butter(f, 250, 1600, 2) * reson(f, 800, 0.7, 3)) * ad(tt(0.32), 0.05, 0.07)
    place(out, norm(foam), at, 0.45)
    # the weight arriving: soft and low, the seat pan and the column taking it
    place(out, norm(hit(modes([95, 160, 262, 420], [0.04, 0.028, 0.018, 0.012], [1, 0.75, 0.5, 0.3], detune=0.03), 0.025, skew=0.5)), at + 0.02, 0.75)
    # clothes on the fabric
    m = n_(0.25)
    cloth = fftconv(sparks(np.full(m, 700.0) * bell(m, 1)), modes([2500, 3900, 5800], [0.0008, 0.0006, 0.0005], [1, 0.8, 0.6]))[:m]
    place(out, norm(cloth), 0.05, 0.05)
    # the gas lift giving a few millimetres: a short breath, the column at the end of its travel
    m = n_(0.2)
    gas = eq(white(m), lambda f: butter(f, 1500, 9000, 2) * reson(f, 2800, 4, 6)) * ad(tt(0.2), 0.015, 0.045)
    place(out, norm(gas), at + 0.04, 0.1)
    place(out, norm(hit(modes([180, 420, 760], [0.02, 0.01, 0.007], [1, 0.6, 0.35]), 0.004)), at + 0.11, 0.25)
    # a tiny creak from the tilt mechanism taking the load
    m = n_(0.07)
    creak = fftconv(stickslip(0.07, 95, 140, 0.08), modes([950, 1700, 2600, 3900], [0.003, 0.0025, 0.002, 0.0015], [1, 0.7, 0.45, 0.25]))[:m]
    place(out, norm(creak * bell(m, 1.2)), at + 0.13, 0.09)
    # settling back a little
    m = n_(0.2)
    place(out, norm(band(white(m), 220, 1600) * ad(tt(0.2), 0.04, 0.05)), at + 0.32, 0.14)
    place(out, norm(hit(modes([95, 160, 262], [0.03, 0.02, 0.014], [1, 0.7, 0.4]), 0.03)), at + 0.34, 0.2)
    return roomy(out, 0.18)


# ---------------------------------------------------------------- coffee

def sip():
    seed(91)
    out = silence(0.62)
    # a careful slurp: air drawn over the hot coffee through nearly closed lips
    a, b = 0.02, 0.29
    m = n_(b - a)
    k = np.linspace(0, 1, m)
    flow = smooth(k / 0.22) * (1 - smooth((k - 0.62) / 0.38))
    flutter = np.maximum(wander(m, 0.004, 0.9), 0.05) * wander(m, 0.02, 0.4)  # the coffee on the lips breaking the air up
    air = stft_shape(white(m) * flow * flutter, lambda ts, fs: butter(fs, 450, 4200, 2)[None, :] *
                     reson(fs[None, :], 760 + 200 * np.clip(ts / (b - a), 0, 1)[:, None], 3, 10) *
                     reson(fs[None, :], 1750, 4, 6))
    bubbles = np.zeros(m)
    for at in np.sort(rng.uniform(0.015, b - a - 0.03, 85)):
        r = np.exp(rng.uniform(np.log(0.0009), np.log(0.0032)))
        place(bubbles, bubble(r, 0.12, rng.lognormal(0, 0.5) * np.interp(at, np.arange(m) / RATE, flow)), at)
    place(out, norm(air) + 0.9 * norm(bubbles), a, 1.0)
    # then a soft swallow: a low, damped catch in the throat and a little liquid
    w = 0.43
    place(out, norm(band(white(n_(0.09)), 110, 600, 2) * ad(tt(0.09), 0.008, 0.03)), w, 0.32)
    place(out, norm(hit(modes([310, 720, 1350], [0.012, 0.007, 0.004], [1, 0.5, 0.25]), 0.0018)), w + 0.004, 0.22)
    for dt, r in [(0.018, 0.0078), (0.034, 0.0062)]:
        place(out, norm(bubble(r, 0.06)), w + dt, 0.1)
    return roomy(out, 0.1)


def cup_down():
    seed(101)
    out = silence(0.4)
    desk, mug = desk_ir(), mug_ir()
    # the foot ring meets the wood on one side, then the whole ring
    for at, amp, contact in [(0.004, 0.45, 0.0012), (0.012, 1.0, 0.0016)]:
        place(out, norm(hit(desk, contact, rough=0.1)), at, amp)
        place(out, norm(hit(mug, contact * 0.8)), at, amp * 0.22)
    m = n_(0.14)  # the coffee rocking once
    place(out, norm(band(white(m), 200, 800) * bell(m, 2) * (1 + 0.5 * np.sin(2 * np.pi * 9 * tt(0.14)))), 0.03, 0.04)
    return roomy(out, 0.15)


def cup_up():
    seed(102)
    out = silence(0.3)
    m = n_(0.07)
    # the foot ring dragging a millimetre or two over the wood as the weight comes off
    scrape = rub(ad(tt(0.07), 0.006, 0.02), 2400, modes([1610, 2900], [0.004, 0.003], [1, 0.5]), hiss=0.4, lo=600, hi=3500)
    place(out, norm(scrape), 0.004, 0.4)
    place(out, norm(hit(desk_ir(), 0.005)), 0.026, 1.0)  # the damp foot ring coming unstuck, the desk let go of the weight
    return roomy(out, 0.15)


def pour():
    seed(111)
    T = 2.75
    n = n_(T)
    t = tt(T)
    start, stop = 0.04, 2.42
    Q = smooth((t - start) / 0.12) * (1 - smooth((t - (stop - 0.22)) / 0.22))  # the flow
    fill = np.cumsum(Q)
    fill /= fill[-1]
    # the air column above the coffee, a quarter-wave pipe, shortening as the mug fills: 620 Hz -> 2 kHz
    L0, L1 = 343 / (4 * 620), 343 / (4 * 2000)
    fc = 343 / (4 * (L0 - (L0 - L1) * fill))
    depth = smooth(fill / 0.08)  # nothing in the bottom yet: the stream hits bare ceramic
    stream = white(n) * Q * wander(n, 0.03, 0.25)
    bub = np.zeros(n)
    rate = Q * (110 + 360 * depth)
    for i in np.nonzero(rng.random(n) < rate / RATE)[0]:
        r = np.exp(rng.uniform(np.log(0.0008), np.log(0.0042)))
        place(bub, bubble(r, 0.1, (r / 0.0042) ** 0.7 * rng.lognormal(0, 0.4)), i / RATE)
    splat = band(white(n), 2500, 9000) * Q * (1 - depth) * wander(n, 0.004, 0.8)
    glug = np.zeros(n)  # air going back into the carafe now and then
    at = start + 0.35
    while at < stop - 0.3:
        place(glug, bubble(rng.uniform(0.0062, 0.0086), 0.05, rng.uniform(0.6, 1.0)), at)
        at += 1 / 6.5 * rng.uniform(0.7, 1.4)
    src = 0.8 * norm(band(stream, 150, 5000, 1)) + 0.9 * norm(bub) + 0.3 * norm(splat) + 0.18 * norm(glug)
    out = stft_shape(src, lambda ts, fs: (lambda f1: butter(fs, 180, 6000, 1)[None, :] *
                                          (1 + 8 * lorentz(fs[None, :], f1, 8) + 2.5 * lorentz(fs[None, :], 3 * f1, 9)))(np.interp(ts, t, fc)[:, None]))
    # the last drops into a full mug
    top = peak(out)
    for dt, r in [(0.12, 0.0026), (0.29, 0.0029)]:
        d = bubble(r, 0.12)
        d[:32] *= np.linspace(0, 1, 32)  # a drop meets the surface over a millisecond
        place(d, band(white(n_(0.01)), 1500, 6000) * ad(tt(0.01), 0.0008, 0.0015), 0, 0.12)
        place(out, norm(d), stop + dt, 0.12 * top)
    return roomy(out, 0.15)


def carafe_down():
    seed(121)
    out = silence(0.5)
    glass = modes([2350, 2372, 4900, 7900], [0.07, 0.065, 0.03, 0.012], [0.5, 0.45, 0.3, 0.12], detune=0.01)
    plate = modes([1450, 3150, 5400], [0.012, 0.008, 0.005], [0.4, 0.3, 0.2], detune=0.02)
    housing = modes([240, 410, 650], [0.014, 0.01, 0.007], [1, 0.7, 0.45], detune=0.02)
    # the rim of the base touching one side, then seating, then a last rock
    for at, amp in [(0.005, 0.45), (0.016, 1.0), (0.031, 0.2)]:
        place(out, norm(hit(glass, 0.0004)), at, amp * 0.5)
        place(out, norm(hit(plate, 0.0005)), at, amp * 0.4)
        place(out, norm(hit(housing, 0.002)), at, amp * 0.55)
    m = n_(0.18)
    place(out, norm(band(white(m), 180, 700) * bell(m, 2) * (1 + 0.6 * np.sin(2 * np.pi * 7 * tt(0.18)))), 0.04, 0.05)
    return roomy(out, 0.15)


# ---------------------------------------------------------------- outside: loops without a seam

# Everything here is circular: noise is made and filtered as one period of itself, envelopes are
# periodic, and whatever runs off the end comes back in at the start. So a loop has no joint to hide.

def ring(n, gain):
    """One period of noise with a given spectrum."""
    f = np.fft.rfftfreq(n, 1 / RATE)
    x = np.fft.irfft(np.fft.rfft(rng.standard_normal(n)) * gain(f), n)
    return x / np.std(x)


def ring_eq(x, gain):
    return np.fft.irfft(np.fft.rfft(x) * gain(np.fft.rfftfreq(len(x), 1 / RATE)), len(x))


def sway(n, lo, hi, depth=1.0):
    """A periodic random drift with its energy between two rates: mean 0, about +-1 (times depth)."""
    f = np.fft.rfftfreq(n, 1 / RATE)
    k = (f >= lo) & (f <= hi)
    X = np.zeros(len(f), dtype=complex)
    m = int(k.sum())
    X[k] = (rng.standard_normal(m) + 1j * rng.standard_normal(m)) / np.sqrt(f[k] / lo)
    x = np.fft.irfft(X, n)
    return depth * np.tanh(0.7 * x / np.std(x)) / 0.7


def ring_shape(x, gain, nfft=2048, hop=512):
    """Filter that changes with time, round the ring: gain(sample index of each frame, freqs)."""
    n = len(x)
    w = np.hanning(nfft + 1)[:-1]
    starts = np.arange(0, n, hop)
    idx = (starts[:, None] + np.arange(nfft)[None, :]) % n
    y = np.fft.irfft(np.fft.rfft(x[idx] * w, axis=1) * gain((starts + nfft // 2) % n, np.fft.rfftfreq(nfft, 1 / RATE)), nfft, axis=1) * w
    out, total = np.zeros(n), np.zeros(n)
    np.add.at(out, idx, y)
    np.add.at(total, idx, np.broadcast_to(w * w, idx.shape))
    return out / total


def ring_place(out, x, at, gain=1.0):
    np.add.at(out, (n_(at) + np.arange(len(x))) % len(out), gain * x)


def ring_conv(x, ir):
    h = np.zeros(len(x))
    h[: len(ir)] = ir
    return np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(h), len(x))


def rms(x):
    return float(np.sqrt(np.mean(np.square(x))))


def soft(x, most=4.0):
    """Round off the rare peaks beyond `most` times the loudness, so the rest can be louder."""
    return most * rms(x) * np.tanh(x / (most * rms(x)))


# the echo of a street: hard fronts 20 m apart, the sound running up and down between them
def canyon_ir(seconds=1.6, far_away=0.0):
    n = n_(seconds)
    ears = []
    for ear in range(2):
        early = np.zeros(n)
        for k in range(1, 9):  # back and forth between the fronts
            at = k * 20 / 343 * rng.uniform(0.55, 1.1) + far_away
            place(early, band(white(n_(0.006)), 200, 5000) * np.hanning(n_(0.006)), at, 0.62**k * rng.choice([-1, 1]))
        tail = stft_shape(white(n), lambda ts, fs: np.exp(-6.91 * np.maximum(ts, 0)[:, None] / (1.45 / (1 + (fs[None, :] / 2600) ** 1.2) + 0.12)))
        tail *= smooth((tt(seconds) - far_away) / 0.06)
        ears.append(early / np.sqrt(np.sum(early**2)) + 1.1 * tail / np.sqrt(np.sum(tail**2)))
    return [e / np.sqrt(np.sum(e**2)) for e in ears]


def wind():
    """Wind at two ears, 60 to 100 m up: the spectrum of turbulence (flat low down, then falling 7 dB and more an
    octave), louder and brighter together as it freshens, different in each ear, with a faint howl off the corners
    of the towers. The slow gusts, seconds long, are not in here: the player makes those, never the same twice."""
    seed(401)
    n = n_(24)
    common = sway(n, 1 / 12, 0.7)
    ears = []
    middle = ring(n, lambda f: np.ones_like(f))
    for ear in range(2):
        u = 1 + 0.06 * common + 0.08 * sway(n, 0.3, 2.5)
        body = 0.55 * middle + 0.83 * ring(n, lambda f: np.ones_like(f))

        def shape(at, f, u=u):
            v = u[at][:, None]
            return v**2 / (1 + (f[None, :] / (150 * v)) ** 2) ** 0.62 * butter(f, 45, None, 2)[None, :] / np.sqrt(1 + (f[None, :] / (1500 * v**2)) ** 2)

        x = ring_shape(body, shape)
        x *= 1 + 0.13 * sway(n, 2.5, 9)
        x /= rms(x)
        # buffeting: the ear's own hollow, thumped now and then by a passing eddy
        knocks = np.maximum(sway(n, 1.5, 6) + 0.5 * common - 0.35, 0) ** 1.5
        thump = ring(n, lambda f: butter(f, 38, 105, 2)) * knocks
        x += 0.26 * thump / rms(thump)
        # the howl: air over an edge rings where it can, higher as it blows harder, coming and going
        howl = np.zeros(n)
        for f0, q, g in [(262, 7, 1.0), (391, 9, 0.6), (655, 8, 0.3)]:
            glide = u ** 1.1 * (1 + 0.05 * sway(n, 0.1, 0.6))
            voice = np.maximum(0.3 + sway(n, 0.08, 0.5) + 0.8 * common, 0) ** 1.4
            y = ring_shape(ring(n, lambda f: butter(f, 120, 1600)), lambda at, f: lorentz(f[None, :], (f0 * glide[at])[:, None], q) ** 0.5 * voice[at][:, None], 4096, 1024)
            howl += g * y / rms(y)
        x += 0.2 * howl / rms(howl)
        ears.append(soft(x))
    return np.array(ears)


def rush():
    """The air at speed, as with your head out of a car: a broad roar, torn rather than smooth. Four bands, each
    flickering at its own rate and in each ear alone; the higher the band, the quicker and deeper."""
    seed(402)
    n = n_(18)
    ears = []
    middle = [ring(n, lambda f: np.ones_like(f)) for _ in range(4)]
    push = sway(n, 0.15, 1.1)
    for ear in range(2):
        x = np.zeros(n)
        for i, (lo, hi, g, r0, r1, deep) in enumerate([(50, 190, 0.95, 1.5, 8, 0.28), (170, 620, 1.0, 2.5, 12, 0.24), (560, 2000, 0.62, 4, 20, 0.27), (1800, 7000, 0.3, 6, 32, 0.34)]):
            source = 0.45 * middle[i] + 0.89 * ring(n, lambda f: np.ones_like(f))
            y = ring_eq(source, lambda f: butter(f, lo, hi, 2) / np.sqrt(1 + (f / lo) ** 1.1))
            y *= np.exp(deep * sway(n, r0, r1) + 0.12 * (i + 1) ** 0.5 * push + 0.08 * sway(n, 0.2, 1.5))
            x += g * y / rms(y)
        ears.append(x)
    return np.array(ears)


def firing(n, rate, wobble, clatter=0.16, cylinders=4):
    """An engine by its firing strokes: a pulse each, never two alike, each cylinder with its own habit, through the
    pipe's resonances; with the tick and rush of the valves and the air it breathes. `rate` is strokes a second."""
    strokes = int(round(n / RATE * rate / cylinders)) * cylinders  # whole turns, to meet itself at the end
    speed = 1 + wobble * sway(n, 0.15, 1.2) + 0.004 * sway(n, 3, 12)
    phase = np.cumsum(speed)
    phase *= strokes / phase[-1]
    at = np.interp(np.arange(strokes), phase, np.arange(n)) + rng.normal(0, 0.0005 * RATE, strokes)
    habit = np.array([1.0, 0.88, 1.06, 0.94, 1.03, 0.9])[:cylinders]
    size = np.tile(habit, strokes // cylinders) * rng.normal(1, 0.09, strokes)
    train = np.zeros(n)
    i = np.floor(at).astype(int)
    k = at - i
    np.add.at(train, i % n, size * (1 - k))
    np.add.at(train, (i + 1) % n, size * k)
    pipe = modes([62, 118, 187, 305, 470, 760, 1240], [0.014, 0.011, 0.008, 0.0055, 0.004, 0.0028, 0.0018], [0.45, 0.8, 1, 1, 0.95, 0.75, 0.5], 0.12)
    pipe = fftconv(force(0.0014, 0.3), pipe)
    body = ring_conv(train, pipe)
    beat = ring_conv(train, np.exp(-tt(0.02) / 0.0045))
    breath = ring(n, lambda f: butter(f, 300, 2400, 1) * reson(f, 620, 1.2, 4)) * (0.25 * np.mean(beat) + beat)
    tick = ring_conv(np.roll(train, n_(0.004)) * rng.normal(1, 0.3, n), modes([2300, 3900, 5600], [0.0011, 0.0008, 0.0006], [1, 0.8, 0.5]))
    return body / rms(body) + clatter * breath / rms(breath) + 0.35 * clatter * tick / rms(tick)


def rubber(n, tread=True):
    """Tyres on asphalt: the stones under the tread and the air squeezed out of it, humped round 900 Hz; the blocks of
    the tread in a pattern of five lengths, so no one note sings; every wheel a little out of round."""
    x = ring(n, lambda f: butter(f, 260, 1500, 2) * reson(f, 880, 1.1, 6) / np.sqrt(1 + (f / 3200) ** 3))
    if tread:
        turns = int(round(n / RATE * 12 / 1.98))
        blocks = np.array([1, 1.14, 0.9, 1.27, 1.06, 0.84, 1.18, 0.95] * 8) * rng.uniform(0.94, 1.06, 64)
        edges = np.concatenate([[0], np.cumsum(blocks)])[:-1] / blocks.sum()
        wheels = np.zeros(n)
        for w in range(4):
            at = (np.arange(turns)[:, None] + edges[None, :] + rng.random()).ravel() / turns * n
            np.add.at(wheels, at.astype(int) % n, rng.normal(1, 0.35, len(at)))
        slap = ring_conv(wheels - wheels.mean(), modes([640, 910, 1280, 1850], [0.0022, 0.0018, 0.0013, 0.0009], [0.8, 1, 0.7, 0.4], 0.12))
        round_ = 2 * np.pi * np.arange(n) / n * turns
        x = x * (1 + 0.07 * np.sin(round_) + 0.05 * np.sin(2 * round_ + 1)) + 0.32 * slap / rms(slap)
    thrum = ring(n, lambda f: butter(f, 45, 190, 2) * reson(f, 88, 1.5, 5))  # the tyre's own body, and the car's
    hiss = ring(n, lambda f: butter(f, 1800, 7500, 1))
    x *= 1 + 0.1 * sway(n, 0.5, 5)
    return x / rms(x) + 0.5 * thrum + 0.11 * hiss


def traffic():
    """Downtown, from the pavement: cars one behind another on this street and the next, all of them at least a lane
    or two away (the near ones are played one by one), their sound thrown back by the fronts; under it the low
    rumble of everything further off, and over it a little of the city's wash."""
    seed(403)
    T = 30
    n = n_(T)
    t = tt(T)
    dry = np.zeros((2, n))
    for i in range(48):
        when = (i + rng.uniform(-0.6, 1.6)) / 48 * T
        aside = rng.uniform(13, 50)
        v = rng.uniform(6.5, 12.5) * rng.choice([-1, 1])
        dt = (t - when + T / 2) % T - T / 2
        along = v * dt
        d = np.hypot(aside, along)
        heavy = rng.random() < 0.14
        level = (aside / d) ** 1.1 * (16 / aside) ** 0.8 * smooth((T / 2 - np.abs(dt)) / 4)
        shift = int(rng.integers(n))
        hum = np.roll(ring(n, lambda f: butter(f, 240, 1300, 2) * reson(f, 820, 1, 5)), shift) * (abs(v) / 10) ** 1.5
        top = ring(n, lambda f: butter(f, 1300, 5000, 2)) * (aside / d) ** 0.7
        rate = (34 if heavy else 52) * rng.uniform(0.8, 1.25)
        pull = firing(n, rate, 0.05, 0.12, 6 if heavy else 4)
        # going by it drops a little in pitch; a whole ring bent by its own place in time still meets itself
        bend = np.arange(n) + (aside - d) / 343 * RATE
        car = (0.9 if not heavy else 1.2) * hum + 0.16 * top + (0.5 if not heavy else 1.0) * np.interp(bend % n, np.arange(n), pull)
        side = 0.5 + 0.42 * np.clip(along / np.maximum(d, 1), -1, 1)
        for ear, g in enumerate([np.cos(0.5 * np.pi * side), np.sin(0.5 * np.pi * side)]):
            dry[ear] += car * level * g
    dry /= rms(dry)
    out = []
    low = ring(n, lambda f: np.ones_like(f))
    for ear, ir in enumerate(canyon_ir()):
        wet = ring_conv(0.75 * dry[ear] + 0.35 * dry[1 - ear], ir)
        rumble = ring_eq(0.7 * low + 0.7 * ring(n, lambda f: np.ones_like(f)), lambda f: butter(f, 42, 120, 2) * reson(f, 64, 2, 4)) * (1 + 0.16 * sway(n, 0.1, 0.8))
        wash = ring(n, lambda f: butter(f, 160, 700, 1) / np.sqrt(1 + (f / 2500) ** 2)) * (1 + 0.1 * sway(n, 0.1, 0.6))
        x = 0.8 * dry[ear] + 0.75 * wet / rms(wet) + 0.6 * rumble / rms(rumble) + 0.4 * wash / rms(wash)
        out.append(x / rms(x))  # nobody's street is louder on one side for long
    return np.array(out)


def tyres():
    seed(404)
    return rubber(n_(9))[None, :]


def engine():
    seed(405)
    x = firing(n_(8), 60, 0.012, 0.2)
    return x[None, :]


def streetcar():
    """Steel wheels on steel rails set in concrete: a hollow roar in two humps, the ground shaking under it, the
    motors' whine through their gears, the fans on the roof, and the bogies over a weld now and then."""
    seed(406)
    n = n_(12)
    roll = ring(n, lambda f: butter(f, 170, 2300, 2) * reson(f, 560, 1.6, 6) * reson(f, 1450, 2.2, 4) / np.sqrt(1 + (f / 1900) ** 2)) * (1 + 0.14 * sway(n, 1.2, 9) + 0.12 * sway(n, 0.2, 1.0))
    shake = ring(n, lambda f: butter(f, 32, 95, 2) * reson(f, 52, 2, 5)) * (1 + 0.3 * sway(n, 0.5, 4))
    fans = ring(n, lambda f: butter(f, 300, 2600, 1) * reson(f, 620, 1.2, 4))
    turn = 1 + 0.004 * sway(n, 0.1, 0.8) + 0.0015 * sway(n, 3, 9)
    ph = np.cumsum(turn) / n
    whine = np.zeros(n)
    for f0, g in [(236, 0.5), (472, 1.0), (708, 0.35), (944, 0.45), (1416, 0.16), (1511, 0.14)]:
        whole = round(f0 * n / RATE)  # whole waves round the ring
        whine += g * np.sin(2 * np.pi * whole * ph / ph[-1] + rng.uniform(0, 6.28)) * (1 + 0.35 * sway(n, 0.3, 5))
    welds = np.zeros(n)
    rail = modes([68, 121, 245, 530, 890, 1420], [0.03, 0.024, 0.014, 0.02, 0.016, 0.01], [1, 0.8, 0.6, 0.4, 0.3, 0.18], detune=0.03)
    for at in (2.1, 7.9):
        for bogie in range(5):  # three long cars on their bogies, two axles each
            for axle in range(2):
                ring_place(welds, hit(rail, 0.004, rough=0.1), at + bogie * 0.62 + axle * 0.15, rng.uniform(0.6, 1))
    return (roll / rms(roll) + 0.6 * shake / rms(shake) + 0.22 * fans / rms(fans) + 0.3 * whine / rms(whine) + 0.3 * welds / rms(welds))[None, :]


def rain():
    """Heavy rain on asphalt, cars and leaves: the hiss of all the far drops, and the near ones one by one."""
    seed(407)
    n = n_(11)
    ears = []
    for ear in range(2):
        hiss = ring(n, lambda f: butter(f, 500, 9000, 1) * reson(f, 4800, 0.7, 4)) * (1 + 0.08 * sway(n, 0.2, 3))
        taps = ring_conv(sparks(np.full(n, 1500.0), 0.55), modes([1900, 3100, 4700, 7100], [0.0012, 0.0009, 0.0007, 0.0004], [0.7, 1, 0.9, 0.6]))
        plops = np.zeros(n)
        for at in rng.uniform(0, 11, 420):
            ring_place(plops, norm(bubble(np.exp(rng.uniform(np.log(0.0008), np.log(0.0026))), 0.1)), at, rng.lognormal(0, 0.4))
        low = ring(n, lambda f: butter(f, 140, 700, 2))
        ears.append(soft(hiss / rms(hiss) + 0.5 * taps / rms(taps) + 0.2 * plops / rms(plops) + 0.2 * low))
    return np.array(ears)


# ---------------------------------------------------------------- what a street does now and then

def in_street(x, wet, far_away=0.0):
    """Heard down a street: the thing itself, and the fronts answering."""
    out = []
    for ir in canyon_ir(1.6, far_away):
        out.append(add((1 - wet) * x / peak(x), wet * 2.2 * fftconv(x / peak(x), ir)))
    return np.array(out)


def gong():
    seed(411)
    out = silence(1.5)
    # a bronze bowl under the floor, hit by a hammer: a bell's odd partials, the lowest pair beating
    bowl = modes([596, 601, 1212, 1570, 2430, 3350, 4480], [0.42, 0.39, 0.22, 0.15, 0.08, 0.045, 0.025], [0.8, 0.6, 1, 0.45, 0.4, 0.22, 0.12], 1.4)
    for at, g in [(0.005, 0.85), (0.315, 1.0)]:
        place(out, hit(bowl, 0.0009), at, g)
        place(out, norm(band(white(n_(0.012)), 900, 5000) * np.exp(-tt(0.012) / 0.002)), at, 0.12 * g * peak(bowl))
    return in_street(far(out, 4500), 0.3)


def horn():
    seed(412)
    T = 0.42
    t = tt(T)
    press = smooth(t / 0.018) * (1 - smooth((t - 0.34) / 0.05))
    x = np.zeros(len(t))
    for f0 in (412, 507):  # the two notes nearly every car has
        ph = 2 * np.pi * np.cumsum(f0 * (1 - 0.035 * np.exp(-t / 0.02)) * (1 + 0.0012 * rng.standard_normal())) / RATE
        for h in range(1, 13):
            x += np.sin(h * ph + rng.uniform(0, 6.28)) * reson(np.array([f0 * h]), 1900, 1.1, 12)[0] / h**1.15
    # three blocks off: the top gone, mostly echo
    return in_street(eq(x * press, lambda f: butter(f, 250, 1500, 1)), 0.75, 0.05)


def squeal():
    seed(413)
    T = 0.85
    n = n_(T)
    t = tt(T)
    # a pad grabbing and letting go as the wheel slows: one wavering note, its neighbours, and the pad's dry rub
    f0 = 2150 * (1 - 0.05 * t / T) * wander(n, 0.07, 0.012)
    ph = 2 * np.pi * np.cumsum(f0) / RATE
    grab = smooth(t / 0.22) * (1 - smooth((t - 0.62) / 0.2)) * np.maximum(wander(n, 0.035, 0.75), 0)
    x = (np.sin(ph) + 0.3 * np.sin(2 * ph + 1) + 0.18 * np.sin(1.49 * ph)) * grab
    rubbing = band(white(n), 900, 5000, 1) * smooth(t / 0.15) * (1 - smooth((t - 0.6) / 0.25))
    return in_street(far(x + 0.35 * rubbing, 5000), 0.45)


def hiss():
    seed(414)
    T = 0.75
    t = tt(T)
    let_go = ad(t, 0.012, 0.12) + 0.35 * ad(np.maximum(t - 0.3, 0), 0.01, 0.06) * (t > 0.3)
    x = stft_shape(white(len(t)) * let_go, lambda ts, fs: butter(fs, 700, None, 2)[None, :] / (1 + (fs[None, :] / (3200 + 3500 * np.exp(-np.maximum(ts, 0) / 0.1))[:, None]) ** 2))
    place(x, norm(hit(modes([210, 420, 790], [0.02, 0.012, 0.008], [1, 0.6, 0.4]), 0.003)), 0.002, 0.3 * peak(x))
    return in_street(x, 0.4)


# ---------------------------------------------------------------- writing

def write(name, x, top, hp=22.0):
    x = dcblock(np.asarray(x, dtype=float), hp)
    if hp > 30:  # a second pole: footfalls and bodies have nothing a speaker could use below this
        x = dcblock(x, hp)
    x = x / peak(x) * top
    env = np.abs(x)
    blk = 256
    env = env[: len(env) // blk * blk].reshape(-1, blk).max(axis=1)
    last = (np.nonzero(env > top * 10 ** (-56 / 20))[0].max() + 1) * blk
    end = min(len(x), last + n_(0.02))
    x = x[:end]
    f = n_(0.04)
    x[-f:] *= np.cos(0.5 * np.pi * np.linspace(0, 1, f)) ** 2
    x[:16] *= np.linspace(0, 1, 16)
    dither = (rng.random(len(x)) - rng.random(len(x)))
    data = np.clip(np.round(x * 32767 + dither), -32768, 32767).astype(np.int16)
    path = f"{OUT}/{name}.wav"
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(data.tobytes())
    print(f"{name:14s} {len(x) / RATE:5.2f} s  peak {np.abs(data).max() / 32767:.2f}  {os.path.getsize(path) / 1024:5.1f} KB")


LEAD = 0.25  # seconds of a loop repeated before and after it, more than any decoder adds or cuts


def write_outside(name, x, level, kbps, rate, loops):
    """To AAC. Loops are set by their loudness, the others by their peak; both leave the coder headroom."""
    if loops:
        x = x / rms(x) * level
        k = n_(LEAD)
        x = np.concatenate([x[:, -k:], x, x[:, :k]], axis=1)
    else:
        x = x / peak(x) * level
        m = n_(0.004)
        x[:, :m] *= np.linspace(0, 1, m)
        m = n_(0.3)
        x[:, -m:] *= np.cos(0.5 * np.pi * np.linspace(0, 1, m)) ** 2
    with tempfile.TemporaryDirectory() as d:
        with wave.open(f"{d}/x.wav", "wb") as w:
            w.setnchannels(len(x))
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(np.clip(np.round(x.T * 32767), -32768, 32767).astype(np.int16).tobytes())
        path = f"{OUT}/{name}.m4a"
        subprocess.run(["afconvert", "-f", "m4af", "-d", f"aac@{rate}", "-b", str(kbps * 1000), "-q", "127", "-s", "0", f"{d}/x.wav", path], check=True)
    print(f"{name:14s} {x.shape[1] / RATE:5.2f} s  peak {np.abs(x).max():.2f}  {os.path.getsize(path) / 1024:5.1f} KB  {'loop' if loops else ''}")


# what is outside: (maker, level, kbit/s, sample rate, whether it loops)
OUTSIDE = {
    "wind": (wind, 0.16, 48, 22050, True),
    "rush": (rush, 0.16, 64, 32000, True),
    "traffic": (traffic, 0.16, 72, 32000, True),
    "tyres": (tyres, 0.16, 48, 32000, True),
    "engine": (engine, 0.16, 40, 22050, True),
    "streetcar": (streetcar, 0.16, 48, 32000, True),
    "rain": (rain, 0.13, 72, 32000, True),
    "gong": (gong, 0.7, 48, 32000, False),
    "horn": (horn, 0.7, 48, 32000, False),
    "squeal": (squeal, 0.7, 48, 32000, False),
    "hiss": (hiss, 0.7, 48, 32000, False),
}

SOUNDS = {
    # peaks set by role, so that one played after another sits right: the door shut is the loudest
    # thing in the flat, footsteps in socks the softest
    "lever": (lever, 0.3),
    "swing": (swing, 0.38),
    "shut": (shut, 0.4),
    "door-open": (door_open, 0.45),
    "door-close": (door_close, 0.62),
    "gate-open": (gate_open, 0.34),
    "gate-close": (gate_close, 0.34),
    "land": (land, 0.55, 55),
    "chair": (chair, 0.3),
    "sit": (sit, 0.25, 55),
    "sip": (sip, 0.25),
    "cup-down": (cup_down, 0.42),
    "cup-up": (cup_up, 0.25),
    "pour": (pour, 0.25),
    "carafe-down": (carafe_down, 0.25),
}
for i, (gap, toe, scuff, top) in enumerate([(0.072, 0.55, 0.6, 0.3), (0.064, 0.5, 0.4, 0.28), (0.083, 0.6, 0.8, 0.31), (0.078, 0.52, 0.5, 0.29)]):
    SOUNDS[f"step-wood-{i + 1}"] = (lambda i=i, g=gap, k=toe, s=scuff: step(200 + i, "wood", g, k, s), top, 55)
for i, (gap, toe, scuff, top) in enumerate([(0.066, 0.5, 0.6, 0.27), (0.074, 0.55, 0.45, 0.26), (0.062, 0.45, 0.8, 0.28), (0.081, 0.52, 0.55, 0.26)]):
    SOUNDS[f"step-tile-{i + 1}"] = (lambda i=i, g=gap, k=toe, s=scuff: step(300 + i, "tile", g, k, s), top, 55)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    only = set(sys.argv[1:])
    for name, (make, top, *hp) in SOUNDS.items():
        if not only or name in only:
            write(name, make(), top, *hp)
    for name, (make, *how) in OUTSIDE.items():
        if not only or name in only:
            write_outside(name, make(), *how)
    total = sum(os.path.getsize(f"{OUT}/{f}") for f in os.listdir(OUT) if f.endswith((".wav", ".m4a")))
    print(f"all sounds: {total / 1024:.0f} KB")
