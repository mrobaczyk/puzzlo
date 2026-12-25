import { makeFen } from 'chessops/fen';
import { puzzles } from '../src/data/puzzles';
import { applyUci, positionFromFen } from '../src/chess/position';
import {
  classifyWhiteScore,
  formatEngineScore,
} from '../src/engine/evaluation';
import { UciEngine } from '../src/engine/uci-engine';

const thresholdCp = 150;

function readDepth(): number {
  const value = Number(process.env.PUZZLO_STOCKFISH_DEPTH ?? 14);
  if (!Number.isInteger(value) || value < 1 || value > 99) {
    throw new Error('PUZZLO_STOCKFISH_DEPTH must be an integer between 1 and 99.');
  }
  return value;
}

async function main(): Promise<void> {
  const executablePath = process.env.STOCKFISH_PATH;
  if (!executablePath) {
    throw new Error('Set STOCKFISH_PATH to the Stockfish executable before running this script.');
  }

  const depth = readDepth();
  const engine = new UciEngine(executablePath);
  try {
    await engine.initialize();
    console.log(`Stockfish evaluation at depth ${depth}; score threshold ±${thresholdCp} cp.\n`);

    for (const puzzle of puzzles) {
      const before = await engine.analyze(puzzle.start.fen, depth);
      const afterPosition = positionFromFen(puzzle.start.fen);
      applyUci(afterPosition, puzzle.start.blunderUci);
      const afterFen = makeFen(afterPosition.toSetup());
      const after = await engine.analyze(afterFen, depth);
      const preventivePosition = positionFromFen(puzzle.start.fen);
      applyUci(preventivePosition, puzzle.prophylaxisUci);
      const preventive = await engine.analyze(makeFen(preventivePosition.toSetup()), depth);
      const engineDiagnosis = classifyWhiteScore(before.scoreWhiteCp, thresholdCp);
      const solvingSideScore =
        afterPosition.turn === 'white' ? after.scoreWhiteCp : -after.scoreWhiteCp;
      const preventiveMoverScore =
        preventivePosition.turn === 'black'
          ? preventive.scoreWhiteCp
          : -preventive.scoreWhiteCp;
      const expectedFirstMoves = puzzle.tree.lines.map((line) => line.moves[0]);
      const listedSolution = expectedFirstMoves.includes(after.bestMove);
      const goalLooksPlausible =
        puzzle.goal === 'win'
          ? solvingSideScore >= thresholdCp
          : Math.abs(solvingSideScore) < thresholdCp;

      console.log(`${puzzle.title} (${puzzle.id})`);
      console.log(
        `  Before blunder: ${formatEngineScore(before.scoreWhiteCp)}; ` +
          `diagnosis ${engineDiagnosis} (${engineDiagnosis === puzzle.diagnosis ? 'matches' : `data says ${puzzle.diagnosis}`})`,
      );
      console.log(
        `  After blunder:  ${formatEngineScore(after.scoreWhiteCp)} from White; ` +
          `${formatEngineScore(solvingSideScore)} from solver; ` +
          `goal ${goalLooksPlausible ? 'plausible' : 'CHECK'}`,
      );
      console.log(
        `  Best move ${after.bestMove}; listed solution ${listedSolution ? 'includes top choice' : 'not top choice'};`,
      );
      console.log(
        `  Preventive move ${puzzle.prophylaxisUci}; ` +
          `${before.bestMove === puzzle.prophylaxisUci ? 'engine top choice' : `engine prefers ${before.bestMove}`}; ` +
          `position after it ${formatEngineScore(preventiveMoverScore)} for the mover`,
      );
      console.log();
    }
  } finally {
    await engine.close();
  }
}

void main().catch((error: unknown) => {
  console.error(`Puzzle evaluation failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
