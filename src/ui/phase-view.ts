import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { lichessLink } from '../chess/lichess-link';
import { positionFromFen } from '../chess/position';
import { puzzles } from '../data/puzzles';
import { testPuzzleIndex, testPuzzles } from '../data/test-puzzles';
import type { Diagnosis, Puzzle } from '../domain/puzzle';
import type { MoveTokenRef } from '../session/move-history';
import {
  availableHintCount,
  nextLineToSolve,
  usedHintCount,
  type SessionState,
} from '../session/session-machine';
import { escapeHtml } from './feedback';
import {
  assessmentStage,
  goalOutcomeText,
  prophylaxisPhaseLabel,
  solverWasLosingBeforeBlunder,
  solvingSideFor,
  type FailedMove,
} from './puzzle-view';
import {
  glyphMarkup,
  renderBlunderMove,
  renderFailedMove,
  renderGameHistoryLine,
  renderMoveTree,
  type TreeHistoryState,
} from './tree-render';

export type AssessmentFeedback =
  | { kind: 'diagnosis'; answer: Diagnosis; correct: boolean }
  | { kind: 'outcome'; answer: 'win' | 'draw'; correct: boolean };

const PHASE_STEPS = [
  { phase: 'diagnosis', label: 'Assess', description: 'Assess the position' },
  { phase: 'tree', label: 'Solve', description: 'Solve every line' },
  {
    phase: 'prophylaxis',
    label: 'Prevent',
    description: 'Find the best move for the position before the blunder',
  },
] as const;

export function diagnosisLabel(
  diagnosis: Diagnosis,
  playerSide: 'white' | 'black',
): string {
  if (diagnosis === 'balanced') return "It's equal";
  const playerWinning =
    (playerSide === 'white' && diagnosis === 'white-advantage') ||
    (playerSide === 'black' && diagnosis === 'black-advantage');
  return playerWinning ? 'You are winning' : 'You are losing';
}

export function renderBoardAnswers(
  selectedPuzzle: Puzzle | undefined,
  currentSession: SessionState | undefined,
  diagnosisFeedback: AssessmentFeedback | undefined,
): string {
  if (!selectedPuzzle || !currentSession || currentSession.phase !== 'diagnosis') return '';
  const stage = assessmentStage(currentSession);
  if (stage === 'before') {
    const solved = Boolean(currentSession.diagnosisSolved);
    const feedback =
      diagnosisFeedback?.kind === 'diagnosis' ? diagnosisFeedback : undefined;
    const answerButton = (answer: Diagnosis, label: string) => {
      const isCorrect = (solved && answer === selectedPuzzle.diagnosis) ||
        (feedback?.answer === answer && feedback.correct);
      const isIncorrect = feedback?.answer === answer && !feedback.correct;
      const marker = isIncorrect
        ? glyphMarkup('incorrect')
        : isCorrect
          ? glyphMarkup('correct')
          : '';
      const classes = `secondary-button${isCorrect ? ' is-correct' : ''}${isIncorrect ? ' is-incorrect' : ''}`;
      return `<button class="${classes}" data-diagnosis="${answer}" ${solved ? 'disabled' : ''}><span>${label}</span>${marker}</button>`;
    };
    const playerSide = solvingSideFor(selectedPuzzle);
    const losingAnswer: Diagnosis =
      playerSide === 'white' ? 'black-advantage' : 'white-advantage';
    return `<div class="answer-grid">
      ${answerButton('balanced', "It's equal")}
      ${answerButton(losingAnswer, "I'm losing")}
    </div>`;
  }
  if (stage === 'outcome' || stage === 'outcome-done') {
    const assessed = stage === 'outcome-done';
    const expected = selectedPuzzle.goal;
    const feedback = diagnosisFeedback?.kind === 'outcome' ? diagnosisFeedback : undefined;
    const answerButton = (answer: 'win' | 'draw', label: string) => {
      const isCorrect =
        (assessed && answer === expected) ||
        (feedback?.answer === answer && feedback.correct);
      const isIncorrect = feedback?.answer === answer && !feedback.correct;
      const marker = isIncorrect
        ? glyphMarkup('incorrect')
        : isCorrect
          ? glyphMarkup('correct')
          : '';
      const classes = `secondary-button${isCorrect ? ' is-correct' : ''}${isIncorrect ? ' is-incorrect' : ''}`;
      return `<button class="${classes}" data-outcome="${answer}" ${assessed ? 'disabled' : ''}><span>${label}</span>${marker}</button>`;
    };
    return `<div class="answer-grid">
      ${answerButton('win', "I'm winning")}
      ${answerButton('draw', 'I can draw')}
    </div>`;
  }
  return '';
}

export function renderNextButton(
  selectedPuzzle: Puzzle | undefined,
  currentSession: SessionState | undefined,
  lastCompletedLineIndex: number | null,
): string {
  if (!selectedPuzzle || !currentSession) return '';
  if (currentSession.phase === 'diagnosis') {
    const stage = assessmentStage(currentSession);
    if (stage === 'before' || stage === 'blunder') {
      if (stage === 'before' && !currentSession.diagnosisSolved) return '';
      const label = solverWasLosingBeforeBlunder(selectedPuzzle)
        ? 'Continue to Assess'
        : 'Continue to Solve';
      return `<button class="primary-button" id="next-phase">${label}</button>`;
    }
    if (stage === 'outcome-done') {
      return '<button class="primary-button" id="next-phase">Continue to Solve</button>';
    }
    return '';
  }
  if (currentSession.phase === 'tree') {
    if (currentSession.solutionRevealed) {
      return `<button class="primary-button" id="next-phase">Continue to ${prophylaxisPhaseLabel(selectedPuzzle)}</button>`;
    }
    if (currentSession.activeLine === null) {
      const allSolved = currentSession.solvedLines.every((solved) => solved);
      if (allSolved) {
        return `<button class="primary-button" id="next-phase">Continue to ${prophylaxisPhaseLabel(selectedPuzzle)}</button>`;
      }
      const nextLine = nextLineToSolve(selectedPuzzle, currentSession, lastCompletedLineIndex);
      const total = selectedPuzzle.tree.lines.length;
      const label =
        total > 1 && nextLine >= 0 ? `Next line (${nextLine + 1}/${total})` : 'Next line';
      return `<button class="primary-button" id="next-phase">${label}</button>`;
    }
  }
  if (currentSession.phase === 'prophylaxis' && currentSession.solutionRevealed) {
    return '<button class="primary-button" id="finish-puzzle">Finish puzzle</button>';
  }
  return '';
}

export function renderBoardActions(
  selectedPuzzle: Puzzle | undefined,
  currentSession: SessionState | undefined,
  failedMove: FailedMove | undefined,
): string {
  if (
    !selectedPuzzle ||
    !currentSession ||
    currentSession.phase === 'complete' ||
    currentSession.phase === 'given-up' ||
    currentSession.solutionRevealed
  ) {
    return '';
  }
  const actions: string[] = [];
  const giveUpLabel = currentSession.phase === 'diagnosis' ? 'Show answer' : 'Show solution';
  const giveUpButton = `<button class="secondary-button" id="give-up">${giveUpLabel}</button>`;
  if (currentSession.phase === 'diagnosis') {
    const stage = assessmentStage(currentSession);
    if ((stage === 'before' && !currentSession.diagnosisSolved) || stage === 'outcome') {
      actions.push(giveUpButton);
    }
  } else if (currentSession.phase === 'tree') {
    const allSolved = currentSession.solvedLines.every((solved) => solved);
    if (!allSolved) {
      if (currentSession.activeLine !== null) {
        const usedHints = usedHintCount(currentSession, selectedPuzzle);
        const totalHints = availableHintCount(selectedPuzzle, currentSession);
        if (usedHints >= totalHints) {
          actions.push(
            `<button class="secondary-button" id="show-next-move" ${failedMove ? 'disabled' : ''}>Show correct move</button>`,
          );
        } else {
          actions.push(`<button class="secondary-button" id="use-hint">
            Hint (${usedHints}/${totalHints})
          </button>`);
        }
      }
      actions.push(giveUpButton);
    }
  } else if (currentSession.phase === 'prophylaxis') {
    const usedHints = usedHintCount(currentSession, selectedPuzzle);
    const totalHints = availableHintCount(selectedPuzzle, currentSession);
    if (usedHints >= totalHints) {
      actions.push(
        `<button class="secondary-button" id="show-next-move" ${failedMove ? 'disabled' : ''}>Show correct move</button>`,
      );
    } else {
      actions.push(`<button class="secondary-button" id="use-hint">
        Hint (${usedHints}/${totalHints})
      </button>`);
    }
    actions.push(giveUpButton);
  }
  return actions.join('');
}

export function renderPhaseInstruction(
  selectedPuzzle: Puzzle | undefined,
  currentSession: SessionState | undefined,
): string {
  if (!selectedPuzzle || !currentSession) return '<p>Select a puzzle to begin.</p>';

  if (currentSession.phase === 'diagnosis') {
    const before = positionFromFen(selectedPuzzle.start.fen);
    const blunderMove = parseUci(selectedPuzzle.start.blunderUci);
    const blunderSan = blunderMove
      ? makeSan(before, blunderMove)
      : selectedPuzzle.start.blunderUci;
    const stage = assessmentStage(currentSession);
    if (stage === 'before') {
      const sideToMove = before.turn === 'white' ? 'White' : 'Black';
      return `
        <p>It's <strong>${sideToMove}</strong> to move. How would you evaluate the position?</p>
      `;
    }
    if (stage === 'blunder') {
      return `<p>Your opponent played <strong>${escapeHtml(blunderSan)}</strong> which is a blunder.</p>`;
    }
    if (stage === 'outcome' || stage === 'outcome-done') {
      return `<p>Your opponent played <strong>${escapeHtml(blunderSan)}</strong> which is a blunder. What can you get now?</p>`;
    }
    return `<p>${goalOutcomeText(selectedPuzzle)}</p>`;
  }

  if (currentSession.phase === 'tree') {
    const solvePrompt =
      selectedPuzzle.tree.lines.length > 1
        ? 'Find the best move and explore every branch.'
        : 'Find the best move.';
    const blunderExplanation = !solverWasLosingBeforeBlunder(selectedPuzzle)
      ? (() => {
          const before = positionFromFen(selectedPuzzle.start.fen);
          const blunderMove = parseUci(selectedPuzzle.start.blunderUci);
          const blunderSan = blunderMove
            ? makeSan(before, blunderMove)
            : selectedPuzzle.start.blunderUci;
          return `<p>Your opponent played <strong>${escapeHtml(blunderSan)}</strong> which is a blunder.</p>`;
        })()
      : '';
    return `${blunderExplanation}<p>${goalOutcomeText(selectedPuzzle)} ${solvePrompt}</p>`;
  }

  if (currentSession.phase === 'prophylaxis') {
    const before = positionFromFen(selectedPuzzle.start.fen);
    const blunderMove = parseUci(selectedPuzzle.start.blunderUci);
    const blunderSan = blunderMove
      ? makeSan(before, blunderMove)
      : selectedPuzzle.start.blunderUci;
    const blundererSide = before.turn;
    const opponentColor = blundererSide === 'white' ? 'White' : 'Black';
    const blundererAdvantage =
      blundererSide === 'white' ? 'white-advantage' : 'black-advantage';
    const prophylaxisPrompt =
      selectedPuzzle.diagnosis === 'balanced'
        ? 'Find the move that saves the draw.'
        : selectedPuzzle.diagnosis === blundererAdvantage
          ? 'Find the move that keeps the advantage.'
          : 'Find the best move.';
    return `
      <p>You now play <strong>${opponentColor}</strong> - the side that blundered with <strong>${escapeHtml(blunderSan)}</strong>. ${prophylaxisPrompt}</p>
    `;
  }

  if (currentSession.phase === 'given-up') {
    return '';
  }

  const blundererSide = positionFromFen(selectedPuzzle.start.fen).turn;
  const blundererAdvantage = blundererSide === 'white' ? 'white-advantage' : 'black-advantage';
  const completionPrefix =
    selectedPuzzle.tree.lines.length > 1
      ? 'You solved every branch and found'
      : 'You found';
  const completion =
    selectedPuzzle.diagnosis === 'balanced'
      ? `${completionPrefix} the move that saves the draw.`
      : selectedPuzzle.diagnosis === blundererAdvantage
        ? `${completionPrefix} the move that keeps the advantage.`
        : `${completionPrefix} the best move.`;
  return `<p>${completion}</p>`;
}

export function renderPhaseTree(
  selectedPuzzle: Puzzle | undefined,
  currentSession: SessionState | undefined,
  currentToken: MoveTokenRef | undefined,
  failedMove: FailedMove | undefined,
  historyState: TreeHistoryState,
): string {
  if (!selectedPuzzle || !currentSession) return '';
  if (currentSession.phase === 'diagnosis') {
    const historyLine = renderGameHistoryLine(selectedPuzzle, currentToken, historyState);
    if (assessmentStage(currentSession) === 'before') {
      return `<section class="move-tree" aria-label="Move tree">
        ${historyLine || '<p class="move-tree-empty">Game moves will appear here when available.</p>'}
      </section>`;
    }
    return `<section class="move-tree" aria-label="Move tree">
      ${historyLine}
      <div class="branch-list move-tree-root-list">
        <div class="branch-fork">
          <div class="branch-line blunder-line">${renderBlunderMove(selectedPuzzle, currentToken)}</div>
        </div>
      </div>
    </section>`;
  }
  const revealAll =
    currentSession.phase === 'complete' ||
    currentSession.phase === 'given-up' ||
    Boolean(currentSession.solutionRevealed);
  return `${renderMoveTree(selectedPuzzle, currentSession, revealAll, currentToken, { failedMove, history: historyState })}${renderFailedMove(currentSession.phase, failedMove)}`;
}

export function renderSummaryActions(currentSession: SessionState | undefined): string {
  if (!currentSession || (currentSession.phase !== 'complete' && currentSession.phase !== 'given-up')) {
    return '';
  }
  return `<div class="summary-actions">
    <button class="secondary-button" id="restart-puzzle">Restart</button>
    <button class="secondary-button" id="analyze-position">Analyze</button>
    <button class="primary-button" id="next-puzzle">Next puzzle</button>
  </div>`;
}

export function renderPuzzleMeta(
  selectedPuzzle: Puzzle,
  currentSession?: SessionState,
): string {
  const puzzleNumber = puzzles.findIndex((item) => item.id === selectedPuzzle.id) + 1;
  const testIndex = testPuzzleIndex(selectedPuzzle);
  const sourceLink = lichessLink(selectedPuzzle);
  const numberMarkup =
    testIndex >= 0
      ? `<span class="puzzle-number test-puzzle-label">Test ${testIndex + 1}/${testPuzzles.length}</span>`
      : `<label class="puzzle-number" for="puzzle-jump">Puzzle
        <input id="puzzle-jump" class="puzzle-jump-input" type="number" min="1" max="${puzzles.length}" value="${puzzleNumber}" inputmode="numeric" aria-label="Go to puzzle number" />/${puzzles.length}
      </label>`;
  const showThemes =
    currentSession?.phase === 'complete' || currentSession?.phase === 'given-up';
  const themesMarkup =
    showThemes && selectedPuzzle.themes.length > 0
      ? `<div class="puzzle-themes" aria-label="Puzzle themes">${[...selectedPuzzle.themes]
          .sort((left, right) => left.localeCompare(right))
          .map((theme) => `<span class="puzzle-theme">${escapeHtml(theme)}</span>`)
          .join('')}</div>`
      : '';
  return `
    <div class="puzzle-meta">
      ${numberMarkup}
      <span id="puzzle-rating" class="rating-pill">${selectedPuzzle.rating}</span>
      <a class="source-link" href="${escapeHtml(sourceLink.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceLink.label)} <span aria-hidden="true">↗</span></a>
    </div>
    ${themesMarkup}
  `;
}

function phaseActiveIndex(currentSession: SessionState): number {
  return currentSession.phase === 'complete'
    ? PHASE_STEPS.length
    : PHASE_STEPS.findIndex((step) => step.phase === currentSession.phase);
}

function solveLineCounter(
  selectedPuzzle: Puzzle,
  currentSession: SessionState,
): { current: number; total: number } | undefined {
  if (
    currentSession.phase !== 'tree' &&
    currentSession.phase !== 'prophylaxis' &&
    currentSession.phase !== 'complete'
  ) {
    return undefined;
  }
  const total = selectedPuzzle.tree.lines.length;
  if (total === 0) return undefined;
  let currentLine = currentSession.activeLine;
  if (currentLine === null) {
    const lastSolved = currentSession.solvedLines.lastIndexOf(true);
    if (lastSolved >= 0) {
      currentLine = lastSolved;
    } else {
      const nextUnsolved = currentSession.solvedLines.findIndex((solved) => !solved);
      currentLine = nextUnsolved >= 0 ? nextUnsolved : total - 1;
    }
  }
  return { current: currentLine + 1, total };
}

export function renderPhaseSteps(
  currentSession: SessionState | undefined,
  selectedPuzzle: Puzzle | undefined,
): string {
  if (!currentSession || currentSession.phase === 'given-up') return '';
  const activeIndex = phaseActiveIndex(currentSession);
  const complete = currentSession.phase === 'complete';
  const showAssessment = Boolean(
    currentSession.diagnosisSolved || currentSession.phase !== 'diagnosis',
  );
  const lineCounter =
    selectedPuzzle ? solveLineCounter(selectedPuzzle, currentSession) : undefined;
  const solveSegments =
    selectedPuzzle && lineCounter
      ? selectedPuzzle.tree.lines.map((_, lineIndex) => ({
          solved: Boolean(currentSession.solvedLines[lineIndex]),
          current:
            currentSession.phase === 'tree' && currentSession.activeLine === lineIndex,
        }))
      : [];
  const assessStepCount =
    selectedPuzzle
      ? solverWasLosingBeforeBlunder(selectedPuzzle)
        ? 2
        : 1
      : 0;
  const assessStage = assessmentStage(currentSession);
  const activeAssessSubstep =
    currentSession.phase !== 'diagnosis'
      ? assessStepCount
      : assessStage === 'before'
        ? 0
        : assessStage === 'outcome'
          ? 1
          : assessStepCount;
  const revealAssessSubsteps =
    currentSession.phase !== 'diagnosis' || Boolean(currentSession.diagnosisSolved);
  const evaluateSubsteps =
    selectedPuzzle && assessStepCount > 0 && revealAssessSubsteps
      ? Array.from({ length: assessStepCount }, (_, index) => ({
          done: index < activeAssessSubstep,
          current: index === activeAssessSubstep,
        }))
      : [];
  return `
    <ol class="phase-steps${complete ? ' is-complete' : ''}" aria-label="${complete ? 'Puzzle complete' : 'Puzzle phases'}">
      ${PHASE_STEPS.map((step, index) => {
        const current = index === activeIndex;
        const done = index < activeIndex;
        const classes = `phase-step${current ? ' is-current' : done ? ' is-done' : ''}`;
        const label =
          showAssessment && index === 2 && selectedPuzzle
            ? prophylaxisPhaseLabel(selectedPuzzle)
            : step.label;
        const counter =
          index === 1 && lineCounter
            ? ` <span class="phase-step-count" aria-label="Line ${lineCounter.current} of ${lineCounter.total}">${lineCounter.current}/${lineCounter.total}</span>`
            : '';
        const description =
          index === 1 && lineCounter
            ? `${step.description} (line ${lineCounter.current} of ${lineCounter.total})`
            : step.description;
        const bar =
          index === 0 && evaluateSubsteps.length > 0
            ? `<span class="phase-step-bar phase-step-bar-lines" aria-hidden="true">${evaluateSubsteps
                .map(
                  (segment) =>
                    `<span class="phase-step-line${segment.done ? ' is-done' : ''}${segment.current ? ' is-current' : ''}"></span>`,
                )
                .join('')}</span>`
            : index === 1 && solveSegments.length > 0
              ? `<span class="phase-step-bar phase-step-bar-lines" aria-hidden="true">${solveSegments
                  .map(
                    (segment) =>
                      `<span class="phase-step-line${segment.solved ? ' is-done' : ''}${segment.current ? ' is-current' : ''}"></span>`,
                  )
                  .join('')}</span>`
              : '<span class="phase-step-bar" aria-hidden="true"></span>';
        return `<li class="${classes}"${current ? ' aria-current="step"' : ''} title="${description}">
          ${bar}
          <span class="phase-step-label">${label}${counter}</span>
        </li>`;
      }).join('')}
    </ol>
  `;
}
