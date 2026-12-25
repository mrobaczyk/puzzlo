# Puzzlo

Puzzlo is a web app for chess calculation training. Extended mode guides you through position assessment, a game blunder, tactical variations, and a preventive move.

## Getting started

Requires Node.js 20.19 or newer.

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

The app includes six local demo puzzles. Their moves are validated as legal; the checkmate and insufficient-material outcomes are checked, but position evaluations are not engine-verified. You can play all four phases, filter by rating/goal/themes, use hints, and save progress to IndexedDB. Reloading resumes an unfinished session.

The full puzzle dataset, Stockfish, PWA support, shard publishing, and GitHub Pages deployment are future work.

## Licensing and data

The code declares GPL-3.0-or-later. Before a public release, add the full license text and required dependency and artwork attributions. The planned Lichess puzzle dataset is CC0-1.0; the current demo puzzles are a separate local test set.
