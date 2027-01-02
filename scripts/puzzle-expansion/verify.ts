import { makeFen } from 'chessops/fen';
import { applyUci, positionFromFen } from '../../src/chess/position';
import { classifyWhiteScore } from '../../src/engine/evaluation';
import type { Diagnosis, PuzzleGoal } from '../../src/domain/puzzle';
import type {
  AnalyzeAtFen,
  CandidateRow,
  MultiPvAnalysis,
  PvLine,
  VerifyResult,
} from './types';

const DIAGNOSIS_THRESHOLD_CP = 150;
const WIN_THRESHOLD_CP = 300;
const DRAW_THRESHOLD_CP = 50;
const UNIQUE_GAP_CP = 250;
const BLUNDER_DROP_CP = 150;

export function worstAlternativeScore(pvs: readonly PvLine[]): number {
  if (pvs.length <= 1) return Number.NEGATIVE_INFINITY;
  return Math.max(...pvs.slice(1).map((pv) => pv.scoreForMoverCp));
}

export function isWinningAnalysis(analysis: MultiPvAnalysis): boolean {
  const first = analysis.pvs[0];
  if (!first) return false;
  const alternatives = worstAlternativeScore(analysis.pvs);
  if (first.mateIn !== undefined) return first.mateIn > 0 && alternatives <= 0;
  return first.scoreForMoverCp >= WIN_THRESHOLD_CP && alternatives <= 0;
}

export function isDrawAnalysis(analysis: MultiPvAnalysis): boolean {
  const first = analysis.pvs[0];
  if (!first) return false;
  if (Math.abs(first.scoreForMoverCp) > DRAW_THRESHOLD_CP) return false;
  return first.scoreForMoverCp - worstAlternativeScore(analysis.pvs) >= UNIQUE_GAP_CP;
}

function isMateScore(analysis: MultiPvAnalysis): boolean {
  const first = analysis.pvs[0];
  return Boolean(first && first.mateIn !== undefined && first.mateIn > 0);
}

function isUniqueProphylaxis(
  analysis: MultiPvAnalysis,
  diagnosis: Diagnosis,
): { ok: boolean; reason: string } {
  const first = analysis.pvs[0];
  if (!first) return { ok: false, reason: 'missing-before-pv' };
  const second = worstAlternativeScore(analysis.pvs);
  if (diagnosis === 'balanced') {
    if (first.scoreForMoverCp < -DIAGNOSIS_THRESHOLD_CP) {
      return { ok: false, reason: 'prophylaxis-below-diagnosis-threshold' };
    }
    if (first.scoreForMoverCp - second < UNIQUE_GAP_CP) {
      return { ok: false, reason: 'prophylaxis-not-unique' };
    }
    return { ok: true, reason: '' };
  }
  if (first.scoreForMoverCp < DIAGNOSIS_THRESHOLD_CP) {
    return { ok: false, reason: 'prophylaxis-below-diagnosis-threshold' };
  }
  if (second > 0) {
    return { ok: false, reason: 'prophylaxis-second-move-not-bad' };
  }
  return { ok: true, reason: '' };
}

function sideToMoveColor(fen: string): 'white' | 'black' {
  const turn = fen.split(' ')[1];
  if (turn === 'w') return 'white';
  if (turn === 'b') return 'black';
  throw new Error(`Invalid FEN side to move: ${fen}`);
}

export async function verifyCandidate(
  row: CandidateRow,
  analyzeAt: AnalyzeAtFen,
  options: { quick: boolean },
): Promise<VerifyResult> {
  const line = row.moves.slice(1);
  if (line.length < 1 || line.length > 15) return { ok: false, reason: 'invalid-line-length' };
  if (line.length % 2 === 0) return { ok: false, reason: 'line-must-end-after-solver-move' };

  const startPosition = positionFromFen(row.fen);
  const blunderer = startPosition.turn === 'white' ? 'white' : 'black';
  const solver = blunderer === 'white' ? 'black' : 'white';
  const blunder = row.moves[0];
  if (!blunder) return { ok: false, reason: 'missing-blunder' };

  let afterBlunder;
  try {
    afterBlunder = startPosition.clone();
    applyUci(afterBlunder, blunder);
  } catch {
    return { ok: false, reason: 'illegal-blunder' };
  }
  const afterFen = makeFen(afterBlunder.toSetup());

  const cache = new Map<string, Promise<MultiPvAnalysis>>();
  const analyze = (fen: string, multipv: number): Promise<MultiPvAnalysis> => {
    const key = `${fen}|${multipv}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = analyzeAt(fen, multipv);
      cache.set(key, pending);
    }
    return pending;
  };

  let before: MultiPvAnalysis;
  let after: MultiPvAnalysis;
  try {
    before = await analyze(row.fen, 2);
    after = await analyze(afterFen, 2);
  } catch (error) {
    return {
      ok: false,
      reason: `engine-error:${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const beforeFirst = before.pvs[0];
  const afterFirst = after.pvs[0];
  if (!beforeFirst || !afterFirst) return { ok: false, reason: 'missing-engine-pv' };

  const beforeWhiteScore =
    blunderer === 'white' ? beforeFirst.scoreForMoverCp : -beforeFirst.scoreForMoverCp;
  const diagnosis = classifyWhiteScore(beforeWhiteScore, DIAGNOSIS_THRESHOLD_CP);
  if (
    (diagnosis === 'white-advantage' && solver === 'white') ||
    (diagnosis === 'black-advantage' && solver === 'black')
  ) {
    return { ok: false, reason: 'solver-advantage-before-blunder' };
  }

  const prophylaxisCheck = isUniqueProphylaxis(before, diagnosis);
  if (!prophylaxisCheck.ok) return { ok: false, reason: prophylaxisCheck.reason };

  const solverScoreAfter = afterFirst.scoreForMoverCp;
  const blunderDrop = beforeFirst.scoreForMoverCp + solverScoreAfter;
  if (blunderDrop < BLUNDER_DROP_CP) {
    return { ok: false, reason: 'blunder-too-small' };
  }

  let goal: PuzzleGoal;
  let mateGoal = false;
  if (afterFirst.mateIn !== undefined) {
    if (afterFirst.mateIn <= 0) return { ok: false, reason: 'goal-ambiguous' };
    if (!isWinningAnalysis(after)) return { ok: false, reason: 'solver-move-not-unique' };
    goal = 'win';
    mateGoal = true;
  } else if (solverScoreAfter >= WIN_THRESHOLD_CP) {
    if (!isWinningAnalysis(after)) return { ok: false, reason: 'solver-move-not-unique' };
    goal = 'win';
  } else if (Math.abs(solverScoreAfter) <= DRAW_THRESHOLD_CP) {
    if (!isDrawAnalysis(after)) return { ok: false, reason: 'draw-move-not-unique' };
    goal = 'draw';
  } else {
    return { ok: false, reason: 'goal-ambiguous' };
  }

  if (afterFirst.move !== line[0]) return { ok: false, reason: 'first-move-mismatch' };

  const prophylaxisUci = beforeFirst.move;
  if (options.quick) {
    return { ok: true, goal, diagnosis, prophylaxisUci, line };
  }

  const position = afterBlunder.clone();
  for (let index = 0; index < line.length; index++) {
    const move = line[index]!;
    if (index % 2 === 0) {
      const fen = makeFen(position.toSetup());
      let analysis: MultiPvAnalysis;
      try {
        analysis = await analyze(fen, 2);
      } catch (error) {
        return {
          ok: false,
          reason: `engine-error:${error instanceof Error ? error.message : String(error)}`,
        };
      }
      const first = analysis.pvs[0];
      if (!first) return { ok: false, reason: 'missing-engine-pv' };
      if (first.move !== move) return { ok: false, reason: `solver-move-mismatch:${index}` };
      if (goal === 'win') {
        if (!isWinningAnalysis(analysis)) return { ok: false, reason: `solver-move-not-unique:${index}` };
      } else if (!isDrawAnalysis(analysis)) {
        return { ok: false, reason: `draw-move-not-unique:${index}` };
      }
    }
    try {
      applyUci(position, move);
    } catch {
      return { ok: false, reason: `illegal-line-move:${index}` };
    }
  }

  const finalFen = makeFen(position.toSetup());
  if (goal === 'win') {
    if (position.isCheckmate()) {
      return { ok: true, goal, diagnosis, prophylaxisUci, line };
    }
    if (position.isStalemate() || position.isInsufficientMaterial()) {
      return { ok: false, reason: 'win-line-ended-in-draw-material' };
    }
    if (mateGoal) return { ok: false, reason: 'mate-line-not-finished' };
    let finalAnalysis: MultiPvAnalysis;
    try {
      finalAnalysis = await analyze(finalFen, 2);
    } catch (error) {
      return {
        ok: false,
        reason: `engine-error:${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const finalFirst = finalAnalysis.pvs[0];
    if (!finalFirst) return { ok: false, reason: 'missing-final-pv' };
    // The opponent is to move in the final position.
    const solverFinalScore = -finalFirst.scoreForMoverCp;
    if (solverFinalScore < WIN_THRESHOLD_CP) {
      return { ok: false, reason: 'win-line-final-eval-too-low' };
    }
    return { ok: true, goal, diagnosis, prophylaxisUci, line };
  }

  if (position.isCheckmate()) return { ok: false, reason: 'draw-line-ended-in-mate' };
  if (position.isStalemate() || position.isInsufficientMaterial()) {
    return { ok: true, goal, diagnosis, prophylaxisUci, line };
  }
  let finalAnalysis: MultiPvAnalysis;
  try {
    finalAnalysis = await analyze(finalFen, 2);
  } catch (error) {
    return {
      ok: false,
      reason: `engine-error:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const finalFirst = finalAnalysis.pvs[0];
  if (!finalFirst) return { ok: false, reason: 'missing-final-pv' };
  const solverFinalScore = -finalFirst.scoreForMoverCp;
  if (Math.abs(solverFinalScore) > DRAW_THRESHOLD_CP) {
    return { ok: false, reason: 'draw-line-final-eval-out-of-range' };
  }
  return { ok: true, goal, diagnosis, prophylaxisUci, line };
}
