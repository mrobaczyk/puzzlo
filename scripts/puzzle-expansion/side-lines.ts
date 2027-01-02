import { makeFen } from 'chessops/fen';
import { applyUci, positionFromFen } from '../../src/chess/position';
import { pruneDuplicateSolverSequences } from '../../src/chess/variation-lines';
import type { PuzzleGoal, PuzzleLine } from '../../src/domain/puzzle';
import { isDrawAnalysis, isWinningAnalysis } from './verify';
import type { AnalyzeAtFen } from './types';

export const MAX_LINE_PLIES = 15;
export const MAX_LINES_PER_PUZZLE = 4;

export interface SideLineInput {
  startFen: string;
  blunderUci: string;
  goal: PuzzleGoal;
  mainLine: string[];
  existingLines?: PuzzleLine[];
}

function replayLine(startFen: string, blunderUci: string, moves: readonly string[]) {
  const position = positionFromFen(startFen);
  applyUci(position, blunderUci);
  for (const move of moves) applyUci(position, move);
  return position;
}

function terminalKey(goal: PuzzleGoal, position: ReturnType<typeof replayLine>): string | undefined {
  if (position.isCheckmate()) return `mate:${makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ')}`;
  if (position.isStalemate()) return `stalemate:${makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ')}`;
  if (position.isInsufficientMaterial()) {
    return `insufficient:${makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ')}`;
  }
  if (goal === 'win') return undefined;
  return undefined;
}

export function dedupeLines(
  lines: readonly PuzzleLine[],
  goal: PuzzleGoal,
  startFen: string,
  blunderUci: string,
): PuzzleLine[] {
  const result: PuzzleLine[] = [];
  const exactKeys = new Set<string>();
  const terminalKeys = new Map<string, number>();
  for (const line of lines) {
    const exactKey = line.moves.join(' ');
    if (exactKeys.has(exactKey)) continue;
    exactKeys.add(exactKey);
    let position: ReturnType<typeof replayLine> | undefined;
    try {
      position = replayLine(startFen, blunderUci, line.moves);
    } catch {
      continue;
    }
    const termKey = terminalKey(goal, position);
    if (termKey) {
      const existingIndex = terminalKeys.get(termKey);
      if (existingIndex !== undefined) {
        const existing = result[existingIndex]!;
        if (line.moves.length > existing.moves.length) {
          exactKeys.delete(existing.moves.join(' '));
          result[existingIndex] = { ...existing, moves: [...line.moves] };
          exactKeys.add(line.moves.join(' '));
        }
        continue;
      }
      terminalKeys.set(termKey, result.length);
    }
    result.push({ ...line, moves: [...line.moves] });
  }
  return pruneDuplicateSolverSequences(result);
}

export function alternativeDefenses(
  analysis: { pvs: ReadonlyArray<{ move: string }> },
  usedMove: string,
  limit = 2,
): string[] {
  const result: string[] = [];
  for (const pv of analysis.pvs) {
    if (pv.move === usedMove) continue;
    if (result.includes(pv.move)) continue;
    result.push(pv.move);
    if (result.length >= limit) break;
  }
  return result;
}

function nextBranchNumber(lines: readonly PuzzleLine[]): number {
  let highest = 1;
  for (const line of lines) {
    const match = /^branch-(\d+)$/.exec(line.id);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

export async function buildSideLines(
  input: SideLineInput,
  analyzeAt: AnalyzeAtFen,
): Promise<{ lines: PuzzleLine[]; rejected: Array<{ lineId: string; reason: string }> }> {
  const baseLines: PuzzleLine[] =
    input.existingLines && input.existingLines.length > 0
      ? input.existingLines.map((line) => ({ id: line.id, moves: [...line.moves] }))
      : [{ id: 'main', moves: [...input.mainLine] }];
  if (baseLines.every((line) => line.moves.length === 0)) {
    return { lines: [], rejected: [] };
  }

  const resultLines: PuzzleLine[] = [];
  const rejected: Array<{ lineId: string; reason: string }> = [];
  const triedDivergences = new Set<string>();
  let nextNumber = nextBranchNumber(baseLines);
  const queue = [...baseLines];

  const tryBuildBranch = async (
    prefix: string[],
  ): Promise<{ moves: string[] } | { reason: string }> => {
    const moves = [...prefix];
    for (let plies = 0; plies < 8; plies++) {
      if (moves.length >= MAX_LINE_PLIES) return { reason: 'line-too-long' };
      let position: ReturnType<typeof replayLine>;
      try {
        position = replayLine(input.startFen, input.blunderUci, moves);
      } catch {
        return { reason: 'illegal-prefix' };
      }
      if (position.isCheckmate() || position.isStalemate() || position.isInsufficientMaterial()) {
        return { reason: 'terminal-before-solver-response' };
      }
      const fen = makeFen(position.toSetup());
      const analysis = await analyzeAt(fen, 2);
      const first = analysis.pvs[0]!;
      if (!first) return { reason: 'missing-solver-pv' };
      if (input.goal === 'win') {
        if (!isWinningAnalysis(analysis)) return { reason: 'solver-move-not-unique' };
      } else if (!isDrawAnalysis(analysis)) {
        return { reason: 'draw-move-not-unique' };
      }
      const solverMove = first.move;
      try {
        applyUci(position, solverMove);
      } catch {
        return { reason: 'illegal-solver-move' };
      }
      moves.push(solverMove);

      if (position.isCheckmate()) {
        return { moves };
      }
      if (input.goal === 'win') {
        if (position.isStalemate() || position.isInsufficientMaterial()) {
          return { reason: 'win-branch-ended-in-draw-material' };
        }
        const isMateLine = first.mateIn !== undefined && first.mateIn > 0;
        if (!isMateLine) {
          const finalFen = makeFen(position.toSetup());
          const finalAnalysis = await analyzeAt(finalFen, 2);
          const finalFirst = finalAnalysis.pvs[0];
          if (!finalFirst) return { reason: 'missing-final-pv' };
          const solverScore = -finalFirst.scoreForMoverCp;
          if (solverScore < 300) return { reason: 'win-branch-eval-too-low' };
          return { moves };
        }
      } else {
        if (position.isStalemate() || position.isInsufficientMaterial()) {
          return { moves };
        }
        const finalFen = makeFen(position.toSetup());
        const finalAnalysis = await analyzeAt(finalFen, 2);
        const finalFirst = finalAnalysis.pvs[0];
        if (!finalFirst) return { reason: 'missing-final-pv' };
        const solverScore = -finalFirst.scoreForMoverCp;
        if (Math.abs(solverScore) > 50) return { reason: 'draw-branch-eval-out-of-range' };
        return { moves };
      }

      if (moves.length >= MAX_LINE_PLIES) return { reason: 'line-too-long' };
      const defenseFen = makeFen(position.toSetup());
      const defenseAnalysis = await analyzeAt(defenseFen, 2);
      const defenseMove = defenseAnalysis.pvs[0]?.move;
      if (!defenseMove) return { reason: 'missing-defense-pv' };
      try {
        applyUci(position, defenseMove);
      } catch {
        return { reason: 'illegal-defense-move' };
      }
      moves.push(defenseMove);
    }
    return { reason: 'line-too-long' };
  };

  while (queue.length > 0 && resultLines.length + baseLines.length < MAX_LINES_PER_PUZZLE) {
    const base = queue.shift()!;
    // Replay incrementally and inspect opponent-to-move nodes (odd indices).
    const prefix = replayStart(input.startFen, input.blunderUci);
    for (let index = 0; index < base.moves.length; index++) {
      if (index % 2 === 1) {
        if (resultLines.length + baseLines.length >= MAX_LINES_PER_PUZZLE) break;
        const fen = makeFen(prefix.toSetup());
        let defenseAnalysis;
        try {
          defenseAnalysis = await analyzeAt(fen, 3);
        } catch {
          continue;
        }
        const usedMove = base.moves[index]!;
        const alternatives = alternativeDefenses(defenseAnalysis, usedMove, 2);
        for (const altMove of alternatives) {
          if (resultLines.length + baseLines.length >= MAX_LINES_PER_PUZZLE) break;
          const divergenceKey = `${base.moves.slice(0, index).join(' ')}|${altMove}`;
          if (triedDivergences.has(divergenceKey)) continue;
          triedDivergences.add(divergenceKey);
          const branchPrefix = [...base.moves.slice(0, index), altMove];
          if (branchPrefix.length >= MAX_LINE_PLIES) continue;
          const built = await tryBuildBranch(branchPrefix);
          const lineId = `branch-${nextNumber}`;
          if ('reason' in built) {
            rejected.push({ lineId, reason: built.reason });
            continue;
          }
          const candidateKey = built.moves.join(' ');
          if ([...baseLines, ...resultLines].some((line) => line.moves.join(' ') === candidateKey)) {
            nextNumber++;
            continue;
          }
          const candidateLine: PuzzleLine = { id: lineId, moves: built.moves };
          resultLines.push(candidateLine);
          queue.push(candidateLine);
          nextNumber++;
        }
      }
      try {
        applyUci(prefix, base.moves[index]!);
      } catch {
        break;
      }
    }
  }

  const allLines = dedupeLines(
    [...baseLines, ...resultLines],
    input.goal,
    input.startFen,
    input.blunderUci,
  ).slice(0, MAX_LINES_PER_PUZZLE);
  return { lines: allLines, rejected };
}

function replayStart(startFen: string, blunderUci: string) {
  const position = positionFromFen(startFen);
  applyUci(position, blunderUci);
  return position;
}
