# Refaktoryzacja `src/main.ts` — plan wdrożenia

**Cel:** zmniejszyć `src/main.ts` z ~3660 linii do czytelnego kontrolera aplikacji przez wydzielenie samodzielnych modułów UI/logiki, bez zmiany zachowania i bez psucia testów.

**Architektura:** wydzielamy najpierw funkcje czyste i widoki (board size, feedback, helpery pozycji/ruchów, strzałki gałęzi, drzewko), a na końcu kontroler analizy silnika z wstrzykniętym hostem. `main.ts` pozostaje orkiestratorem stanu sesji, renderu strony i eventów.

**Tech stack:** TypeScript, Vite, Vitest + happy-dom, Chessground, chessops.

## Ograniczenia globalne
- Zachowanie UI, ID elementów, klasy CSS, teksty i kolejność eventów bez zmian.
- Komentarze w kodzie po angielsku.
- Po każdym kroku `npm run check` musi przechodzić (obecnie 121 testów).
- Nie zmieniamy danych puzzli ani logiki `session-machine` / storage / silnika poza przeniesieniem kodu.

## Review Focus
- Fokus klawiatury i skróty (Space/strzałki/Escape) po przeniesieniu handlerów.
- Kolejność inicjalizacji: `render` i kontroler analizy korzystają z funkcji i stanu zadeklarowanych później.
- Mocki Vitest (`@lichess-org/chessground`, `../src/engine/stockfish-wasm`) muszą nadal działać po przeniesieniu importów.
- Współdzielony stan `gameHistoryState.expanded` między renderem drzewka i analizą.
- Zapis/odczyt postępu i zachowanie `Show answer` / `Show solution` / `Show next move`.

---

### Task 1: Board sizing i feedback
**Pliki:**
- Utwórz: `src/ui/board-size.ts`
- Utwórz: `src/ui/feedback.ts`
- Zmodyfikuj: `src/main.ts`
- Test: istniejące `tests/ui-flows.test.ts`

**Interfejsy:**
- `board-size.ts`: `clampBoardSize`, `applyBoardSize(root, width)`, `currentBoardSize(root)`, `saveBoardSize(root, width)`, `restoreBoardSize(root)`
- `feedback.ts`: `escapeHtml`, `errorMessage`, `showFeedback`, `reportError`

- [ ] Przenieś funkcje rozmiaru planszy i feedbacku do modułów, zaimportuj w `main.ts`.
- [ ] `npm run check` — PASS.
- [ ] Commit.

### Task 2: Helpery pozycji, ruchów i glifów
**Pliki:**
- Utwórz: `src/ui/puzzle-view.ts`
- Zmodyfikuj: `src/main.ts`

**Interfejsy:**
- `FailedMove` (typ), `assessmentStage`, `solverWasLosingBeforeBlunder`, `goalOutcomeText`, `positionAfterBlunderFor`, `nextMoveForSession`, `nextTokenForSession`, `nextMoveBeforePosition`, `nextMoveSan`, `resumedPosition`, `lastMoveForSession`, `moveNotation`, `chessgroundLastMove`, `glyphForMove`, `resumedGlyph`, `glyphForPlayedMove`, `glyphForFrame`, `arrowShapeForMove`, `previewForToken`, `parseMoveToken`, `sameMoveToken`, `frameIndexForToken`, `prophylaxisPhaseLabel`, `solvingSideFor`.

- [ ] Przenieś funkcje czyste, usuń duplikaty z `main.ts`, zostaw w `main.ts` tylko cienki wrapper `solvingSide()`.
- [ ] `npm run check` — PASS.
- [ ] Commit.

### Task 3: Strzałki różnic gałęzi
**Pliki:**
- Utwórz: `src/ui/branch-arrows.ts`
- Zmodyfikuj: `src/main.ts`

**Interfejsy:**
- `BranchDifference`, `branchDifferenceBetween`, `branchDifferenceForLine`, `branchLineIndicesForMove`, `formatLineNumberRange`, `branchArrowsForDifference`, `branchDifferenceNotice`, `commonPrefixLength`.
- `branchDifferenceNotice` wylicza stronę rozwiązującą z `selectedPuzzle`, bez globalnego `solvingSide()`.

- [ ] Przenieś funkcje i podmień importy; `animateLineTransition` korzysta z zaimportowanego `commonPrefixLength`.
- [ ] `npm run check` — PASS.
- [ ] Commit.

### Task 4: Render drzewka i historii partii
**Pliki:**
- Utwórz: `src/ui/tree-render.ts`
- Zmodyfikuj: `src/main.ts`

**Interfejsy:**
- `TreeHistoryState { expanded: boolean }`
- `glyphMarkup`, `renderLineMoves`, `renderBlunderMove`, `renderPreventiveMoveLine`, `renderFailedMove(currentPhase, failedMove)`, `renderGameHistoryLine(selectedPuzzle, currentToken, historyState)`, `renderMoveTree(selectedPuzzle, currentSession, revealAll, currentToken, options: { failedMove?: FailedMove; history: TreeHistoryState })`.
- `main.ts`: `gameHistoryExpanded` zastąpione `gameHistoryState`.

- [ ] Przenieś kod drzewka/historii; zaktualizuj `renderPhaseTree` i handler rozwijania historii.
- [ ] `npm run check` — PASS.
- [ ] Commit.

### Task 5: Kontroler analizy silnika
**Pliki:**
- Utwórz: `src/ui/analysis.ts`
- Zmodyfikuj: `src/main.ts`

**Interfejsy:**
- `AnalysisController` z metodami: `isActive()`, `hasEngine()`, `renderGauge()`, `renderPanel()`, `updatePanelDom()`, `refreshBoardShapes()`, `engineShapes()`, `enter()`, `exit()`, `step(delta)`, `jumpToToken(token)`, `playMove(before, nextPosition, moveUci)`, `deepen()`, `stop()`, `request()`, `reset()`.
- `createAnalysisController(host)` z getterami/setterami dla `puzzle`, `session`, `position`, `lastMoveUci`, `boardGlyph`, `failedMove`, `ground`, `boardCanMove`, `keyboardCursor`, `keyboardSelected`, `historyState` i callbackami `render`, `resetForAnalysis`, `restoreSessionView`.

- [ ] Przenieś stan i funkcje analizy do kontrolera; `main.ts` korzysta wyłącznie z API kontrolera.
- [ ] Upewnij się, że mock `StockfishAnalysis` w testach nadal jest używany.
- [ ] `npm run check` — PASS.
- [ ] Commit.

### Task 5b: Widoki faz i paneli
**Pliki:**
- Utwórz: `src/ui/phase-view.ts`
- Zmodyfikuj: `src/main.ts`

**Interfejsy:**
- `AssessmentFeedback`, `diagnosisLabel`, `renderBoardAnswers`, `renderNextButton`, `renderBoardActions`, `renderPhaseInstruction`, `renderPhaseTree`, `renderSummaryActions`, `renderPuzzleMeta`, `renderPhaseSteps`.

- [x] Przenieś renderery faz/odpowiedzi/przycisków do `phase-view.ts`; `main.ts` przekazuje aktualny stan jako parametry.
- [x] `npm run check` — PASS.
- [x] Commit.

### Task 6: Weryfikacja końcowa
- [x] Sprawdź rozmiar `src/main.ts` i brak pozostałości po przeniesionych funkcjach (`src/main.ts`: 1876 linii z 3669; 7 modułów w `src/ui/`).
- [x] `npm run check` — PASS (121 testów, 15 plików).
- [x] Commit podsumowujący.
