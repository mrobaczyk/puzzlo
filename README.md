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

## Prototype

The app includes 176 curated test puzzles based on Lichess games. They cover checkmates, non-mate winning advantages, defensive-move equality/drawing positions, and insufficient-material draws. Their moves are validated as legal, and the Lichess-derived puzzles were checked with Stockfish so every solver move is the only good move at that position (including `PV2 <= 0` for winning and mating lines). **56 puzzles include additional Stockfish-verified alternative defense branches** (27 winning and 29 drawing), for 242 tree lines in total. The preventive move is uniquely best: in balanced positions `PV1 - PV2 >= 2.5`, and in advantage positions `PV2 <= 0`; ratings are illustrative. You can play all three phases and save progress to IndexedDB. When the starting position is losing, Assess has a second substep after the opponent's blunder asking whether you can now win or draw; the Solve instruction then states the outcome. Hints cover themes, move type, piece type (when multiple pieces of that type and color are on the board), or the piece's starting square without naming its destination; use **Give up** to reveal the solution line and preventive move. The session panel shows the puzzle number, rating, and a link to the puzzle on Lichess (or the post-blunder position for custom puzzles). Reloading resumes an unfinished session. Lichess-derived puzzles use the same IDs as Lichess, and any puzzle can be opened directly with `?puzzle=<id>` (or `?puzzle=<number>`). Hidden test puzzles for edge cases are available only by direct path: `/test1` (stalemate), `/test2` (mate), `/test3` (long history + promotion blunder), `/test4` (promotion solution), `/test5` (insufficient material), `/test6` (odd long history + multiple lines), `/test7` (Saavedra underpromotion to rook), `/test8` (branches differing only by promotion piece); they do not affect puzzle counts or saved progress.

After finishing or giving up a puzzle, **Analyze** enters free analysis on the board: you can play any legal moves for either side, navigate the analysis line with arrows, use **+** to search deeper continuously until the square **Stop** button is pressed (the buttons replace each other), and see live Stockfish evaluation with 3 PV lines and Lichess-style best-move arrows. Analysis runs locally with the portable Lichess Stockfish WASM build (`stockfish.js`, GPL-3.0); the worker and WASM files are emitted with the app, so no engine server is needed. Stockfish files are distributed under GPL-3.0.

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

The code declares GPL-3.0-or-later. Before a public release, add the full license text and required dependency and artwork attributions. The planned Lichess puzzle dataset is CC0-1.0; the current test positions are separate from that dataset.
