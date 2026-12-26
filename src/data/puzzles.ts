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
    prophylaxisUci: 'e2e3',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'demo-scholars-mate',
    title: "Scholar's Mate",
    rating: 900,
    themes: ['checkmate', 'king attack'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3',
      blunderUci: 'g8f6',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['h5f7'] }],
    },
    prophylaxisUci: 'g7g6',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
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
    prophylaxisUci: 'g1h3',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'demo-tactic-two',
    title: 'Decisive Check',
    rating: 1400,
    themes: ['checkmate', 'check'],
    source: 'handcrafted-demo',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: 'rn3br1/pb1kpp2/2pp3p/1p1Pn1p1/1P3P2/P3K3/N1P1P2q/1R1Q1BNR w - - 0 21',
      blunderUci: 'b1a1',
    },
    tree: {
      lines: [{ id: 'mate', label: 'Checkmate', moves: ['h2f4'] }],
    },
    prophylaxisUci: 'h1h2',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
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
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
];
