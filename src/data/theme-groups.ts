export interface ThemeGroup {
  id: string;
  label: string;
  icon: string;
  themes: string[];
}

export const THEME_GROUPS: ThemeGroup[] = [
  {
    id: 'phases',
    label: 'Phases',
    icon: '♟',
    themes: [
      'opening',
      'middlegame',
      'endgame',
      'rook endgame',
      'bishop endgame',
      'pawn endgame',
      'knight endgame',
      'queen endgame',
      'queen rook endgame',
    ],
  },
  {
    id: 'motifs',
    label: 'Motifs',
    icon: '⚔',
    themes: [
      'advanced pawn',
      'attacking f2 f7',
      'capturing defender',
      'discovered attack',
      'double check',
      'exposed king',
      'fork',
      'hanging piece',
      'kingside attack',
      'pin',
      'queenside attack',
      'sacrifice',
      'skewer',
      'trapped piece',
    ],
  },
  {
    id: 'advanced',
    label: 'Advanced',
    icon: '✦',
    themes: [
      'attraction',
      'clearance',
      'collinear move',
      'discovered check',
      'defensive move',
      'deflection',
      'interference',
      'intermezzo',
      'quiet move',
      'x-ray attack',
      'zugzwang',
    ],
  },
  {
    id: 'mates',
    label: 'Mates',
    icon: '♔',
    themes: ['checkmate', 'mate in 1', 'mate in 2', 'mate in 3', 'mate in 4', 'mate in 5'],
  },
  {
    id: 'mate-themes',
    label: 'Mate themes',
    icon: '♛',
    themes: [
      'anastasia mate',
      'arabian mate',
      'back rank mate',
      'balestra mate',
      'blind swine mate',
      'boden mate',
      'corner mate',
      'double bishop mate',
      'dovetail mate',
      'epaulette mate',
      'hook mate',
      'kill box mate',
      "pillsbury's mate",
      "morphy's mate",
      'opera mate',
      'swallowstail mate',
      'triangle mate',
      'vukovic mate',
      'smothered mate',
    ],
  },
  {
    id: 'special-moves',
    label: 'Special moves',
    icon: '♞',
    themes: ['castling', 'en passant', 'promotion', 'underpromotion'],
  },
  {
    id: 'goals',
    label: 'Goals',
    icon: '◎',
    themes: ['equality', 'advantage', 'crushing', 'checkmate'],
  },
  {
    id: 'lengths',
    label: 'Lengths',
    icon: '⏱',
    themes: ['one move', 'short', 'long', 'very long'],
  },
  {
    id: 'origin',
    label: 'Origin',
    icon: '★',
    themes: ['master', 'master vs master', 'super gm'],
  },
];

export function allGroupedThemes(): string[] {
  return [...new Set(THEME_GROUPS.flatMap((group) => group.themes))];
}
