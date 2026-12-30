# Third-Party Notices and Attributions

Puzzlo is licensed under the **GNU General Public License v3.0 or later**
(`GPL-3.0-or-later`). The full license text is in [`LICENSE`](LICENSE).

Copyright (c) 2026 Puzzlo contributors.

## Runtime dependencies and bundled assets

The following components are included in, or form part of, the production
application distributed in `dist/`:

### Chessground (`@lichess-org/chessground` 10.5.0)

- **License:** GPL-3.0-or-later
- **Copyright:** Lichess Team and Chessground contributors
- **Source:** https://github.com/lichess-org/chessground
- **Used for:** the chess board UI, move animation, arrows/circles, SVG
  glyphs, and Lichess board/piece assets.
- **Assets:** `assets/chessground.base.css`, `assets/chessground.brown.css`,
  and `assets/chessground.cburnett.css` are distributed by the Chessground
  package. This includes the brown board theme and the **cburnett** piece
  set by Colin M.L. Burnett, as bundled by Chessground/Lichess. The SVG
  glyphs rendered on the board (`glyphToSvg`, `endgameGlyphs`) also come
  from Chessground's `glyph` module.

### chessops (`chessops` 0.15.2)

- **License:** GPL-3.0-or-later
- **Copyright:** Niklas Fiekas
- **Source:** https://github.com/niklasf/chessops
- **Used for:** chess rules, legal move validation, FEN/SAN/UCI handling,
  checkmate/stalemate/insufficient-material detection.
- **Transitive dependency:** `@badrap/result` 0.3.1 (MIT, Copyright (c)
  2018 Badrap Oy, https://github.com/badrap/result), whose MIT license text
  is reproduced below.

### Stockfish / stockfish.js (`stockfish.js` 10.0.2)

- **License:** GPL-3.0
- **Copyright:** Stockfish team and Stockfish contributors; JavaScript/WASM
  build by Niklas Fiekas
- **Upstream engine:** https://github.com/official-stockfish/Stockfish
- **JavaScript/WASM build:** https://github.com/niklasf/stockfish.js
- **Bundled files:** `dist/stockfish/stockfish.wasm.js` and
  `dist/stockfish/stockfish.wasm`
- **Modifications in the portable build:** exposed as a Web Worker,
  single-threaded search, interruptible iterative deepening, 32 MB memory
  limit, Syzygy tablebases disabled, benchmark disabled (see the
  `stockfish.js` README for details).
- Corresponding source is available from the upstream repositories above
  and the `stockfish.js` package version 10.0.2.

### idb (`idb` 8.0.4)

- **License:** ISC
- **Copyright:** Copyright (c) 2016, Jake Archibald <jaffathecake@gmail.com>
- **Source:** https://github.com/jakearchibald/idb
- **Used for:** IndexedDB access for saved progress and attempts.

```text
ISC License (ISC)
Copyright (c) 2016, Jake Archibald <jaffathecake@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### @badrap/result (`@badrap/result` 0.3.1)

- **License:** MIT
- **Copyright:** Copyright (c) 2018 Badrap Oy
- **Source:** https://github.com/badrap/result

```text
MIT License

Copyright (c) 2018 Badrap Oy

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Data sources and attribution

### Lichess puzzle data

- **Source:** Lichess puzzle database,
  https://database.lichess.org/#puzzles
- **License:** CC0-1.0 (public domain dedication)
- The Lichess-derived puzzles in `src/data/puzzles.ts` use Lichess puzzle
  IDs and are based on positions, move histories, themes, ratings, and
  Lichess puzzle links from that database. The full database archive is
  not committed to or shipped with the application (local copies under
  `data/` are ignored by Git).
- The remaining handcrafted puzzles and the hidden `/test1`–`/test8` test
  puzzles are original test data created for Puzzlo.
- Puzzlo is an independent project and is not affiliated with or endorsed
  by Lichess. Lichess names, puzzle IDs, and links are used for attribution
  and navigation to the original puzzles/games.

## Build and development tools (not included in the production bundle)

These tools are used locally/CI to build and test Puzzlo. They are not
included in the deployed application assets, but their licenses are listed
for completeness:

| Package | Version | License |
|---|---|---|
| Vite | 8.4.6 | MIT |
| Vitest | 5.1.2 | MIT |
| TypeScript | 7.1.2 | Apache-2.0 |
| happy-dom | 21.0.4 | MIT |
| fake-indexeddb | 6.2.9 | Apache-2.0 |
| tsx | 4.23.16 | MIT |
| @types/node | 26.6.12 | MIT |
