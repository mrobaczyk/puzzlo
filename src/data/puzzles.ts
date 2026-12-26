import type { Puzzle } from '../domain/puzzle';

export const puzzles: Puzzle[] = [
  {
    id: 'demo-fools-mate',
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
      lines: [{ id: 'mate', moves: ['d8h4'] }],
    },
    prophylaxisUci: 'e2e3',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'demo-scholars-mate',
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
      lines: [{ id: 'mate', moves: ['h5f7'] }],
    },
    prophylaxisUci: 'g7g6',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'demo-tactic-two',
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
      lines: [{ id: 'mate', moves: ['h2f4'] }],
    },
    prophylaxisUci: 'h1h2',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'lichess-extended-01',
    rating: 1294,
    themes: ['checkmate', 'endgame', 'long variation'],
    source: 'lichess-game',
    sourceGameUrl: 'https://lichess.org/2vPFpEkA#51',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: '2r3rk/1ppR1Qpp/6p1/p1q5/2P5/7P/P1P3P1/4R2K b - - 1 26',
      blunderUci: 'c8d8',
    },
    tree: {
      lines: [
        {
          id: 'rook-exchange',
          moves: ['d7d8', 'g8d8', 'e1e8', 'd8e8', 'f7e8', 'c5f8', 'e8f8'],
        },
        {
          id: 'queen-check',
          moves: ['d7d8', 'c5g1', 'h1g1', 'g8d8', 'e1e8', 'd8e8', 'f7e8'],
        },
        {
          id: 'back-rank',
          moves: ['d7d8', 'g8f8', 'd8f8', 'c5f8', 'f7f8'],
        },
      ],
    },
    prophylaxisUci: 'b7b6',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'lichess-extended-02',
    rating: 1463,
    themes: ['checkmate', 'endgame', 'sacrifice', 'very long'],
    source: 'lichess-game',
    sourceGameUrl: 'https://lichess.org/2RHF4qPP#63',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: '6rk/1R1Q2pp/p1P2p2/2q1pP2/P2p2R1/7P/6PK/2r5 b - - 7 32',
      blunderUci: 'd4d3',
    },
    tree: {
      lines: [
        {
          id: 'promotion-defense',
          moves: ['d7g7', 'g8g7', 'b7b8', 'c5f8', 'b8f8', 'g7g8', 'g4g8'],
        },
      ],
    },
    prophylaxisUci: 'c5c6',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'lichess-extended-03',
    rating: 1242,
    themes: ['checkmate', 'back rank mate', 'very long'],
    source: 'lichess-game',
    sourceGameUrl: 'https://lichess.org/oItR6ubz#29',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: 'rnb2r1k/ppRpNQpp/1b5n/4P1N1/8/8/Pq1BK1PP/5B1R b - - 0 15',
      blunderUci: 'h6f7',
    },
    tree: {
      lines: [
        {
          id: 'back-rank-net',
          moves: ['g5f7', 'f8f7', 'c7c8', 'b6d8', 'c8d8', 'f7f8', 'd8f8'],
        },
      ],
    },
    prophylaxisUci: 'b2e5',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'lichess-extended-04',
    rating: 1451,
    themes: ['checkmate', 'endgame', 'long variation'],
    source: 'lichess-game',
    sourceGameUrl: 'https://lichess.org/pC3HeyN8#61',
    goal: 'win',
    diagnosis: 'balanced',
    start: {
      fen: '2k1r3/p1pp4/1p6/6Bp/3QN1qP/6p1/PP4P1/5B1K b - - 0 31',
      blunderUci: 'e8e4',
    },
    tree: {
      lines: [{ id: 'rook-sacrifice', moves: ['f1a6', 'c8b8', 'd4h8', 'e4e8', 'h8e8'] }],
    },
    prophylaxisUci: 'g4e4',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
  {
    id: 'lichess-extended-05',
    rating: 1613,
    themes: ['checkmate', 'deflection', 'fork', 'back rank mate'],
    source: 'lichess-game',
    sourceGameUrl: 'https://lichess.org/h71VTJrw#70',
    goal: 'win',
    diagnosis: 'white-advantage',
    start: {
      fen: '8/P4kpp/R3b3/1BB2p2/5P2/2n1p3/1r4PP/6K1 w - - 3 36',
      blunderUci: 'a7a8q',
    },
    tree: {
      lines: [{ id: 'promotion-trap', moves: ['b2b1', 'b5f1', 'c3e2', 'g1h1', 'b1f1'] }],
    },
    prophylaxisUci: 'b5e8',
    hints: ['themes', 'treeShape', 'moveKind', 'piece', 'goal'],
    prophylaxisHints: ['piece', 'goal', 'moveKind'],
  },
];
