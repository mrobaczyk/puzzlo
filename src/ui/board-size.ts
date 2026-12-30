export const BOARD_SIZE_STORAGE_KEY = 'puzzlo.boardSize';
export const DEFAULT_BOARD_SIZE = 580;
export const MIN_BOARD_SIZE = 320;
export const MAX_BOARD_SIZE = 750;

export function clampBoardSize(width: number): number {
  const shellWidth = Math.min(window.innerWidth - 40, 1200);
  const availableMax = Math.max(
    MIN_BOARD_SIZE,
    shellWidth - 24 - 420,
  );
  const max = Math.min(MAX_BOARD_SIZE, availableMax);
  return Math.max(MIN_BOARD_SIZE, Math.min(max, width));
}

export function applyBoardSize(root: HTMLElement, width: number): void {
  root.style.setProperty('--board-size', `${Math.round(clampBoardSize(width))}px`);
}

export function currentBoardSize(root: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(root).getPropertyValue('--board-size'));
  return clampBoardSize(Number.isFinite(value) ? value : DEFAULT_BOARD_SIZE);
}

export function saveBoardSize(root: HTMLElement, width: number): void {
  const clamped = clampBoardSize(width);
  applyBoardSize(root, clamped);
  try {
    localStorage.setItem(BOARD_SIZE_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage failures; resizing still works for the current session.
  }
}

export function restoreBoardSize(root: HTMLElement): void {
  try {
    const saved = Number(localStorage.getItem(BOARD_SIZE_STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) {
      applyBoardSize(root, saved);
      return;
    }
  } catch {
    // Ignore storage failures.
  }
  applyBoardSize(root, DEFAULT_BOARD_SIZE);
}
