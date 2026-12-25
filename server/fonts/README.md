# Fonts of the link-preview card

resvg draws the card with these files only. `../cardFonts.ts` picks the family for each string from the characters the files have.

| File | Family and weight | Source | Licence |
|---|---|---|---|
| `aw-*.ttf` | AW Wide 600/700/800, AW Text 500/600: Classic, Latin-1 only | Archivo | `OFL.txt` |
| `ZenMaruGothic-Black.ttf`, `ZenMaruGothic-Bold.ttf` | Zen Maru Gothic 900, 700 | `google/fonts`, `ofl/zenmarugothic` | `OFL-zen-maru-gothic.txt` |
| `Fredoka-Bold.ttf` | Fredoka 700 | `google/fonts`, `ofl/fredoka/Fredoka[wdth,wght].ttf` | `OFL-fredoka.txt` |
| `Geist-SemiBold.ttf` | Geist 600 | `google/fonts`, `ofl/geist/Geist[wght].ttf` | `OFL-geist.txt` |
| `IBMPlexSans-Bold.ttf`, `IBMPlexSans-SemiBold.ttf` | IBM Plex Sans 700, 600 | `IBM/plex`, `packages/plex-sans/fonts/complete/ttf` | `OFL-ibm-plex-sans.txt` |

IBM reserves the font name "Plex": those two files are IBM's own, byte for byte. Never subset, convert or rename them.

The other three declare no reserved name and are cut down to Latin and Latin Extended. The commands, with fonttools 4.62.1 and the source files (2026-12-25) in the current folder (`-I` keeps Python from importing code that sits beside a download):

```bash
subset() { python3 -I -m fontTools.subset "$1" --output-file="$2" --name-IDs='*' --no-hinting \
  --unicodes='U+0020-024F,U+02BB-02DC,U+1E00-1EFF,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215'; }

subset ZenMaruGothic-Black.ttf out/ZenMaruGothic-Black.ttf
subset ZenMaruGothic-Bold.ttf out/ZenMaruGothic-Bold.ttf

# Variable fonts: one static file per weight first.
python3 -I -m fontTools.varLib.instancer 'Fredoka[wdth,wght].ttf' wdth=100 wght=700 --update-name-table -o fredoka-700.ttf
subset fredoka-700.ttf out/Fredoka-Bold.ttf
python3 -I -m fontTools.varLib.instancer 'Geist[wght].ttf' wght=600 --update-name-table -o geist-600.ttf
subset geist-600.ttf out/Geist-SemiBold.ttf
```

SHA-256 of the source files:

```
6bd74fe76cd39ee0ec18775c3661d845343fb3f6f8fa09a3076638417baf741f  ZenMaruGothic-Black.ttf
fe24426b9c8b5523a0146a8235c8674eccf0493af354a53ec895c3596d9eb745  ZenMaruGothic-Bold.ttf
2ba02e68b152868aef9ba28e24b3648c7d457fe6f25c761f2c2c53fb61a73fc8  Fredoka[wdth,wght].ttf
73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659  Geist[wght].ttf
22f59d358e8b9b9fb38ac6ee26a7ea7263ffa1c89a9056c101acff5add91f5d6  IBMPlexSans-Bold.ttf
c51119b25f4a296da2b66edf3201b9aa1735091ed7efc1fca0313346f3851a4d  IBMPlexSans-SemiBold.ttf
```

After adding or changing a file, update `THEME_FILES` and `CHARS` in `../cardFonts.ts`; `../ogCard.test.ts` compares them with the files.
