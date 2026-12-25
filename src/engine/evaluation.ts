import type { Diagnosis } from '../domain/puzzle';

export interface EngineAnalysis {
  depth: number;
  bestMove: string;
  scoreWhiteCp: number;
}

export function parseUciAnalysis(
  lines: readonly string[],
  sideToMove: 'w' | 'b',
  bestMoveLine: string,
): EngineAnalysis {
  const bestMove = /^bestmove (\S+)/.exec(bestMoveLine)?.[1];
  if (!bestMove || bestMove === '(none)') {
    throw new Error(`Stockfish returned an invalid best move: ${bestMoveLine}`);
  }

  let selected: { depth: number; scoreCp: number } | undefined;
  for (const line of lines) {
    const depth = /\bdepth (\d+)\b/.exec(line)?.[1];
    const score = /\bscore (cp|mate) (-?\d+)\b/.exec(line);
    if (!depth || !score) continue;

    const scoreValue = Number(score[2]);
    const scoreCp =
      score[1] === 'mate'
        ? Math.sign(scoreValue) * (100_000 - Math.abs(scoreValue))
        : scoreValue;
    const parsedDepth = Number(depth);
    if (!selected || parsedDepth >= selected.depth) {
      selected = { depth: parsedDepth, scoreCp };
    }
  }

  if (!selected) throw new Error('Stockfish returned no centipawn or mate evaluation.');

  return {
    depth: selected.depth,
    bestMove,
    scoreWhiteCp: sideToMove === 'w' ? selected.scoreCp : -selected.scoreCp,
  };
}

export function classifyWhiteScore(scoreWhiteCp: number, thresholdCp = 150): Diagnosis {
  if (scoreWhiteCp >= thresholdCp) return 'white-advantage';
  if (scoreWhiteCp <= -thresholdCp) return 'black-advantage';
  return 'balanced';
}

export function formatEngineScore(scoreCp: number): string {
  if (Math.abs(scoreCp) >= 99_000) return scoreCp > 0 ? '+MATE' : '-MATE';
  return `${scoreCp > 0 ? '+' : ''}${(scoreCp / 100).toFixed(2)}`;
}
