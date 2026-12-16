#!/usr/bin/env python3
"""
Extract the "Ohh Voices" samples (General MIDI program 54, bank 0) from the
FluidR3_GM SoundFont into small mono WAV files for playback (spec §8).

Source: FluidR3_GM.sf2 by Frank Wen, released under the MIT licence (see
src/audio/samples/FluidR3-LICENSE.txt). The file used was the one in the
Debian/Ubuntu package fluid-soundfont-gm 3.1-5.3:

    apt-get download fluid-soundfont-gm
    dpkg-deb -x fluid-soundfont-gm_3.1-5.3_all.deb x
    python3 scripts/extract-ooh-samples.py x/usr/share/sounds/sf2/FluidR3_GM.sf2

    sha256(FluidR3_GM.sf2) = 74594e8f4250680adf590507a306655a299935343583256f3b722c48a1bc1cb0

What it does, per sample zone (root keys 48, 54, 60, 66, 72, 78):
  - averages the left and right channels to mono (they are 94–99.9 % correlated),
  - keeps the SoundFont's own sample rate, root key and loop points,
  - scales every sample by one common rule so the sustained (looped) part of
    each has the same loudness, as loud as the peakiest sample allows,
  - writes 16-bit PCM WAV plus src/audio/samples/manifest.ts.
The C7 zone (root 84) is left out: no vocal part in the presets goes that high,
and the F♯6 sample covers up to C7 within a tritone.

Needs Python 3 and numpy only.
"""
import struct
import sys
import wave
from pathlib import Path

import numpy as np

PROGRAM = 53  # zero-based GM program 53 = "Voice Oohs" ("Ohh Voices" in FluidR3)
ROOTS = [48, 54, 60, 66, 72, 78]
OUT = Path(__file__).resolve().parent.parent / 'src' / 'audio' / 'samples'


def chunks(data, off, end):
    while off < end:
        cid, size = struct.unpack_from('<4sI', data, off)
        yield cid.decode('latin1'), off + 8, size
        off += 8 + size + (size & 1)


def read_sf2(path):
    data = Path(path).read_bytes()
    assert data[:4] == b'RIFF' and data[8:12] == b'sfbk', 'not a SoundFont 2 file'
    lists = {}
    for cid, off, size in chunks(data, 12, len(data)):
        if cid == 'LIST':
            lists[data[off:off + 4].decode()] = {c: (o, s) for c, o, s in chunks(data, off + 4, off + size)}
    pdta = lists['pdta']

    def records(name, fmt):
        o, s = pdta[name]
        n = struct.calcsize(fmt)
        return [struct.unpack_from(fmt, data, o + i * n) for i in range(s // n)]

    phdr = records('phdr', '<20sHHHIII')
    pbag = records('pbag', '<HH')
    pgen = records('pgen', '<HH')
    inst = records('inst', '<20sH')
    ibag = records('ibag', '<HH')
    igen = records('igen', '<HH')
    shdr = records('shdr', '<20sIIIIIBbHH')

    def gens(bags, genlist, i):
        out = {}
        for g in range(bags[i][0], bags[i + 1][0]):
            op, amount = genlist[g]
            out[op] = amount
        return out

    return data, lists['sdta']['smpl'][0], phdr, pbag, pgen, inst, ibag, igen, shdr, gens


def main(path):
    data, smpl, phdr, pbag, pgen, inst, ibag, igen, shdr, gens = read_sf2(path)
    name = lambda b: b.split(b'\0')[0].decode('latin1')
    p = next(i for i, h in enumerate(phdr[:-1]) if h[1] == PROGRAM and h[2] == 0)
    # first preset zone that names an instrument (gen 41); all zones use the same samples
    inst_id = next(z[41] for z in (gens(pbag, pgen, b) for b in range(phdr[p][3], phdr[p + 1][3])) if 41 in z)
    zones = [gens(ibag, igen, b) for b in range(inst[inst_id][1], inst[inst_id + 1][1])]
    by_root = {}
    for z in zones:
        if 53 not in z:
            continue  # global zone
        s = shdr[z[53]]
        root = z.get(58, s[6])  # overridingRootKey, else the sample's own pitch
        keys = (z[43] & 0xFF, z[43] >> 8)
        side = 'L' if s[9] == 4 else 'R'
        by_root.setdefault(root, {'keys': keys})[side] = s

    def pcm(s):
        return np.frombuffer(data, dtype='<i2', count=s[2] - s[1], offset=smpl + 2 * s[1]).astype(np.float64)

    items = []
    for root in ROOTS:
        z = by_root[root]
        left, right = z['L'], z['R']
        assert (left[1] - left[3], left[2], left[5]) == (right[1] - right[3], right[2] - right[1] + left[1], right[5]), 'L/R mismatch'
        mono = (pcm(left) + pcm(right)) / 2
        start = left[1]
        loop = (left[3] - start, left[4] - start)
        items.append({'root': root, 'keys': z['keys'], 'rate': left[5], 'mono': mono, 'loop': loop, 'name': name(left[0])})

    # one gain rule for all: equal loop-region RMS, limited by the peakiest sample
    for it in items:
        a, b = it['loop']
        it['rms'] = float(np.sqrt(np.mean(it['mono'][a:b] ** 2)))
        it['peak'] = float(np.abs(it['mono']).max())
    target = min(32000 * it['rms'] / it['peak'] for it in items)

    OUT.mkdir(parents=True, exist_ok=True)
    lines = []
    for it in items:
        gain = target / it['rms']
        out = np.clip(np.round(it['mono'] * gain), -32768, 32767).astype('<i2')
        fname = f"ooh-{it['root']}.wav"
        with wave.open(str(OUT / fname), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(it['rate'])
            w.writeframes(out.tobytes())
        a, b = it['loop']
        lines.append(
            f"  {{ root: {it['root']}, low: {it['keys'][0]}, high: {it['keys'][1]}, file: '{fname}', "
            f"rate: {it['rate']}, loopStart: {a}, loopEnd: {b} }}, // {it['name']} x{gain:.3f}"
        )
        print(f"{fname}: {len(out)} frames @ {it['rate']} Hz, loop {a}-{b}, gain {gain:.3f}")

    (OUT / 'manifest.ts').write_text(
        '/**\n'
        ' * Generated by scripts/extract-ooh-samples.py from FluidR3_GM.sf2 ("Ohh Voices",\n'
        ' * GM program 54; MIT licence, see FluidR3-LICENSE.txt). Loop points are in\n'
        ' * sample frames at each file\'s own rate. Do not edit by hand.\n'
        ' */\n'
        'export interface OohSample {\n'
        '  /** MIDI note the sample sounds at. */\n'
        '  root: number;\n'
        '  /** Key range the sample plays (inclusive), as in the SoundFont. */\n'
        '  low: number;\n'
        '  high: number;\n'
        '  file: string;\n'
        '  rate: number;\n'
        '  loopStart: number;\n'
        '  loopEnd: number;\n'
        '}\n\n'
        'export const OOH_SAMPLES: OohSample[] = [\n' + '\n'.join(lines) + '\n];\n'
    )


if __name__ == '__main__':
    main(sys.argv[1])
