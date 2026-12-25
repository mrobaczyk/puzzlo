import type { Puzzle } from '../domain/puzzle';

export const puzzles: Puzzle[] = [
  {
    id: 'demo-fools-mate',
    title: "Fool's Mate",
    rating: 700,
    themes: ['checkmate', 'king attack'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
      blunderUci: 'g2g4',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['d8h4'] }],
    },
    prophylaxisUci: 'g2g3',
    hints: [
      { type: 'theme', text: 'Look for the exposed diagonal to the king.' },
      { type: 'goal', text: 'The goal is checkmate.' },
      { type: 'line', text: 'The queen can use the h4 square.' },
    ],
    prophylaxisHints: [
      { type: 'theme', text: 'Watch the diagonal leading to the king.' },
      { type: 'line', text: 'Advance the g-pawn before the blunder.' },
    ],
  },
  {
    id: 'demo-scholars-mate',
    title: "Scholar's Mate",
    rating: 900,
    themes: ['checkmate', 'king attack'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'white-advantage',
    start: {
      fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3',
      blunderUci: 'g8f6',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['h5f7'] }],
    },
    prophylaxisUci: 'g7g6',
    hints: [
      { type: 'theme', text: 'The queen and bishop are aimed at f7.' },
      { type: 'goal', text: 'Look for checkmate.' },
      { type: 'line', text: 'The queen can capture the pawn on f7.' },
    ],
    prophylaxisHints: [
      { type: 'theme', text: 'The f7 square is the key to the position.' },
      { type: 'line', text: 'Use the g-pawn to challenge the queen.' },
    ],
  },
  {
    id: 'demo-tactic-one',
    title: 'Exposed King',
    rating: 1200,
    themes: ['checkmate', 'king attack'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'black-advantage',
    start: {
      fen: 'rn3br1/pbpkppp1/3p3p/1p1P4/5Pn1/PP4q1/NRPKP3/3Q1BNR w - - 4 16',
      blunderUci: 'e2e3',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['g3e3'] }],
    },
    prophylaxisUci: 'd1a1',
    hints: [
      { type: 'theme', text: 'The king on d2 is vulnerable to checks.' },
      { type: 'goal', text: 'The goal is checkmate.' },
      { type: 'line', text: 'Look for possible queen captures.' },
    ],
    prophylaxisHints: [
      { type: 'theme', text: 'Look for a safer square for the queen.' },
      { type: 'line', text: 'Move the queen away from the d-file.' },
    ],
  },
  {
    id: 'demo-tactic-two',
    title: 'Decisive Check',
    rating: 1400,
    themes: ['checkmate', 'check'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'black-advantage',
    start: {
      fen: 'rn3br1/pb1kpp2/2pp3p/1p1Pn1p1/1P3P2/P3K3/N1P1P2q/1R1Q1BNR w - - 0 21',
      blunderUci: 'b1a1',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['h2f4'] }],
    },
    prophylaxisUci: 'd1d4',
    hints: [
      { type: 'theme', text: 'The king on e3 has few escape squares.' },
      { type: 'goal', text: 'The goal is checkmate.' },
      { type: 'line', text: 'Look for a queen check.' },
    ],
    prophylaxisHints: [
      { type: 'theme', text: 'The queen can help cover the king.' },
      { type: 'line', text: 'Move the queen to d4.' },
    ],
  },
  {
    id: 'demo-tactic-three',
    title: 'Diagonal Checkmate',
    rating: 1600,
    themes: ['checkmate', 'check'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'black-advantage',
    start: {
      fen: 'rn3br1/pb1kp3/2pp3p/1p1Pnpp1/1P2KP2/P7/N1P1P2q/1R1Q1BNR w - - 0 22',
      blunderUci: 'e4e3',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['h2f4'] }],
    },
    prophylaxisUci: 'e4d4',
    hints: [
      { type: 'theme', text: 'Notice the exposed king.' },
      { type: 'goal', text: 'The goal is checkmate.' },
      { type: 'line', text: 'Look for a queen check.' },
    ],
    prophylaxisHints: [
      { type: 'theme', text: 'The king is exposed on the fourth rank.' },
      { type: 'line', text: 'Move the king toward d4.' },
    ],
  },
  {
    id: 'demo-bare-kings',
    title: 'Bare Kings',
    rating: 500,
    themes: ['endgame', 'insufficient material'],
    source: 'handcrafted-demo',
    goal: 'draw',
    diagnosis: 'balanced',
    start: {
      fen: '7k/8/8/8/8/8/8/K7 w - - 0 1',
      blunderUci: 'a1a2',
    },
    tree: {
      lines: [{ id: 'draw', label: 'Drawn ending', moves: ['h8g8'] }],
    },
    prophylaxisUci: 'a1b1',
    hints: [
      { type: 'theme', text: 'Only the two kings remain.' },
      { type: 'goal', text: 'The goal is a draw.' },
      { type: 'line', text: 'Move the king one square toward the center.' },
    ],
    prophylaxisHints: [
      { type: 'theme', text: 'The position has insufficient material to checkmate.' },
      { type: 'goal', text: 'Keep the position drawn.' },
    ],
  },
];
