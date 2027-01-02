# Puzzlo

Puzzlo is a web app for chess calculation training. Extended mode guides you through position assessment, tactical calculation starting from an opponent blunder, and a preventive move.

## Getting started

Requires Node.js 24 or newer.

```sh
npm install
npm run dev
```

Run tests and create a production build:

```sh
npm test
npm run build
```

## Browser requirements

Puzzlo targets current evergreen desktop and mobile browsers (the latest and previous major versions of Chrome, Edge, Firefox, and Safari, including Chrome on Android and Safari on iOS). It requires:

- JavaScript ES modules and modern ES2022-level features (for example `Array.prototype.at` and `String.prototype.replaceAll`),
- Pointer Events and touch input for the board,
- IndexedDB for saved progress and `localStorage` for the saved board size,
- WebAssembly and Web Workers for local Stockfish analysis.

Without WebAssembly/Web Worker support the puzzles and saved progress still work, but the local analysis engine is unavailable. No internet connection is required after the app assets have loaded.

## Data storage and IndexedDB

Puzzlo has no backend or account system. Progress and attempts are stored locally in the browser:

- **IndexedDB database `puzzlo_db` (version 1):**
  - `puzzle_progress` (key `puzzleId`, indexes `by_status`, `by_updated_at`, `by_rating`): one record per puzzle with `rating`, `status` (`in-progress` / `completed` / `given-up`), `phase`, `attempts`, `hintsUsed`, `updatedAt`, `session` (including `phase`, `assessmentStage`, `solvedLines`, `activeLine`, `nextPly`, hint usage and `hintVersion`), and `puzzleFingerprint`;
  - `attempts` (key `attemptId`, indexes `by_puzzle_id`, `by_timestamp`): individual diagnosis, tree and prophylaxis attempts with `puzzleId`, `timestamp`, `phase`, `correct`, and optional `moveUci`;
  - `filter_presets` (key `id`, index `by_updated_at`): reserved for saved filter presets;
  - `meta` (key `key`): reserved metadata.
- **`localStorage` key `puzzlo.boardSize`:** board width chosen with the resize handle; storage failures are ignored and resizing still works for the current tab.
- **Temporary in-memory mode:** if IndexedDB cannot be opened or fails while reading or writing (blocked or private storage, quota errors, a corrupt database or corrupt records), Puzzlo switches to an in-memory store for the current tab and shows **Progress not saved** in the top bar. Puzzles remain fully playable, but progress and attempts from that tab are discarded when it closes.
- Hidden test puzzles (`/test1`–`/test8`) do **not** write progress or attempts, so they never affect completed counts or saved sessions.
- Progress is scoped to the browser origin, so `http://localhost:3000`, `http://127.0.0.1:3000`, and the deployed GitHub Pages URL have separate databases. Private/incognito windows may discard storage when closed.
- Each saved session includes a puzzle fingerprint. If the puzzle definition changes, an outdated saved session is restarted with a notice; completed status is preserved when replaying or restarting a puzzle.

There is currently no cloud sync or built-in export/import UI. Clearing site data removes all Puzzlo progress.

### Diagnosing IndexedDB

1. Open the browser DevTools (usually `F12`) → **Application** (Chrome/Edge) or **Storage** (Firefox/Safari) → **IndexedDB** → **`puzzlo_db`**.
2. Check the object stores `puzzle_progress`, `attempts`, `filter_presets`, and `meta`. In `puzzle_progress`, find the record by `puzzleId` (for example `Rh3aa`) and inspect `status`, `phase`, `updatedAt`, `puzzleFingerprint`, and the nested `session`.
3. To list progress from the DevTools Console:

```js
const req = indexedDB.open('puzzlo_db');
req.onsuccess = () => {
  const db = req.result;
  const tx = db.transaction('puzzle_progress', 'readonly');
  const all = tx.objectStore('puzzle_progress').getAll();
  all.onsuccess = () => {
    console.table(
      all.result.map(({ puzzleId, status, phase, updatedAt }) => ({
        puzzleId,
        status,
        phase,
        updatedAt: new Date(updatedAt).toLocaleString(),
      })),
    );
    db.close();
  };
};
```

4. To reset one puzzle, delete its record from `puzzle_progress` in DevTools and reload. To reset everything, use DevTools **Delete database** for `puzzlo_db` or run `indexedDB.deleteDatabase('puzzlo_db')`, close all Puzzlo tabs, and reload. If deletion is blocked, an open tab still holds a connection to the database.
5. If progress is not saving, confirm you are on the same origin as the saved session, you are not in private mode with storage disabled, and the browser has storage/quota available; check the Console for IndexedDB errors. A persistent **Progress not saved** badge in the top bar means Puzzlo could not use IndexedDB and is running in temporary in-memory mode until the tab is closed. A notice such as **“Saved session was outdated and has been restarted.”** means the saved session's puzzle fingerprint no longer matches the current puzzle data and was intentionally reset.

## Prototype

The app includes **4200 curated puzzles** based on Lichess games (3599 winning, 601 drawing), all sourced from the Lichess puzzle database. The corpus covers all 73 Lichess themes (including generic-only puzzles whose themes were supplemented with exact structural tags) and includes checkmates, non-mate winning advantages, defensive-move equality/drawing positions, stalemates, and insufficient-material draws. Their moves are validated as legal, and the puzzles were checked with Stockfish at `depth 16` with `MultiPV=2` and audited with deeper searches (`depth 22`/`24` and `movetime 3000`/`MultiPV=3`) so every solver move is the only good move at that position (including `PV2 <= 0` for winning and mating lines). **793 puzzles include additional Stockfish-verified alternative defense branches**, for 5139 tree lines in total (up to 4 lines and 15 plies per puzzle). The preventive move is uniquely best: in balanced positions `PV1 - PV2 >= 2.5`, and in advantage positions `PV2 <= 0`; ratings are illustrative. The local expansion pipeline is available via `npm run expand:puzzles -- <stage>` (`candidates`, `quick`, `verify`, `lines`, `history`, `report`, `audit`, `merge`); intermediate data is stored in git-ignored `build-data/expansion/`. You can play all three phases and save progress to IndexedDB. When the solver is losing before the opponent's blunder, Assess asks a second question (whether you can now win or draw) that includes the blunder explanation; otherwise a single click moves straight to Solve with the blunder explained there. Hints cover themes, move type, piece type (when multiple pieces of that type and color are on the board), or the piece's starting square without naming its destination; after all hints are used, the Hint button is replaced by **Show correct move**, which reveals the move in a **CORRECT MOVE** hint entry (**The correct move is …** with an arrow) while keeping the board playable; a move played from that hint does not show the ✓ glyph. Use **Show answer** / **Show solution** to reveal the evaluation or the whole solution without jumping to another position, then continue with **Continue to …** or finish the revealed preventive move with **Finish puzzle**. The session panel shows the puzzle number, rating, and a link to the puzzle on Lichess (or the post-blunder position for custom puzzles). Reloading resumes an unfinished session. Lichess-derived puzzles use the same IDs as Lichess, and any puzzle can be opened directly with `?puzzle=<id>` (or `?puzzle=<number>`). Hidden test puzzles for edge cases are available only by direct path: `/test1` (stalemate), `/test2` (mate), `/test3` (long history + promotion blunder), `/test4` (promotion solution), `/test5` (insufficient material), `/test6` (odd long history + multiple lines), `/test7` (Saavedra underpromotion to rook), `/test8` (branches differing only by promotion piece); they do not affect puzzle counts or saved progress.

After finishing or giving up a puzzle, **Analyze** enters free analysis on the board: each position gets a 3-second default Stockfish search (`go movetime 3000`), you can play any legal moves for either side, navigate the analysis line with arrows, use **+** to search deeper continuously (`go infinite`) until the square **Stop** button is pressed (the buttons replace each other), and see live Stockfish evaluation with 3 PV lines and Lichess-style best-move arrows. Analysis runs locally with the portable Lichess Stockfish WASM build (`stockfish.js`, GPL-3.0); the worker and WASM files are emitted with the app, so no engine server is needed. Stockfish files are distributed under GPL-3.0.

The board keeps the solver's perspective throughout a puzzle. The session panel highlights the current phase.
The board uses the official `@lichess-org/chessground` library with Lichess board and piece assets, coordinates inside the board, legal-move and last-move/check highlights, and right-click or shift-drag arrows and circles.
Board glyphs are Lichess SVG badges: `??` for a blunder, `✓` for a correct move, `✗` for an incorrect move, a red `#` for checkmate, and a light-blue lock for stalemate; multiple glyphs on one square stack like on Lichess. Assessment answers also show feedback beside the selected button.
Use the arrows below the board to review played moves; return to the latest position to continue. Once all puzzles are completed, they can be replayed.

## Deployment

Pushes to `main` run the GitHub Pages workflow, which tests and builds the site for `/puzzlo/`. Configure Pages to use GitHub Actions as its source.

## Local Stockfish evaluation

The optional evaluation script uses a Stockfish executable already installed on your machine. It is not bundled with the app or committed to this repository.

In PowerShell, set the executable path and run the evaluator:

```powershell
$env:STOCKFISH_PATH = 'C:\path\to\stockfish-windows-x86-64-universal.exe'
$env:PUZZLO_STOCKFISH_DEPTH = '14'
npm run evaluate:puzzles
```

The script reports evaluations before and after the blunder, the engine's preferred move, and the position after the preventive move. Scores are shown from White's perspective; position assessments use a ±1.5-pawn threshold. Results help review the test puzzle data but do not automatically rewrite it.

The repository's `puzzle-author` custom agent can create and review additional
test puzzles, including longer variations and defensive branches.
The `code-reviewer` custom agent reviews code changes and their assumptions.

The full puzzle dataset, a bundled Stockfish engine, PWA support, and shard publishing are future work.

## Licensing and data

Puzzlo is licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). The full license text is in [`LICENSE`](LICENSE). Third-party license texts and attributions — including Chessground, chessops, Stockfish/stockfish.js, idb, Lichess Chessground assets and cburnett piece graphics, and the Lichess puzzle database (CC0-1.0) — are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Puzzlo is an independent project and is not affiliated with or endorsed by Lichess.
