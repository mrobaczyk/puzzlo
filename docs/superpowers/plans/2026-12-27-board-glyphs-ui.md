# Board i glify jak Lichess + porządek w UI — plan wdrożenia

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plansza, ruchy, podświetlenia i glify działają jak w Lichessie (oficjalny chessground + SVG glifów), a UI pokazuje tylko użyteczne informacje.

**Architecture:** Migrujemy z `chessground` 9.2.1 na `@lichess-org/chessground` 10.5.0, konfigurujemy planszę jak Lichess i rysujemy glify przez `drawable.autoShapes` z `customSvg` z modułu `@lichess-org/chessground/glyph`. Wykrywanie mata i układanie glifów są czystymi helperami w `src/chess/board-glyph.ts`, używanymi przez planszę, historię i notację. Na końcu usuwamy zbędne teksty, tytuł i stopkę.

**Tech Stack:** TypeScript, Vite, Vitest, chessops, `@lichess-org/chessground` 10.5.0.

**Spec:** `docs/superpowers/specs/2026-12-27-board-glyphs-ui-design.md`

## Global Constraints

- Kod produktu i testów po angielsku; komentarze w kodzie po angielsku.
- Brak metod `static` w Utilsach/MonoBehaviour (projekt TS — trzymać logikę w czystych funkcjach/instancjach zgodnie z istniejącym stylem).
- Nie ruszać changelisty Perforce z `#review-...` (repo jest git; nie dotyczy).
- Zachować istniejącą logikę sesji, walidacji i zapisu postępu.
- Wszystkie testy i build muszą przechodzić (`npm run check`).

## Review Focus

- Ruch dający mata w historii/PLANSZY/notacji: `#` zamiast zwykłego glifu, także dla błędów i prób; test w Task 2/3.
- Wiele glifów na jednym polu: stack 0..3 od prawej do lewej, maks. 4, bez gubienia glifów z innych pól; test w Task 2.
- Glify na krawędzi planszy (górny rząd / prawa kolumna) nie mogą być przycinane przez `.board-frame`; weryfikacja w Task 5.
- Celowniki/podpowiedź (żółte podświetlenie) i glify muszą współistnieć w `autoShapes`; test `boardGlyphShapes` w Task 2.
- Współrzędne muszą być widoczne wewnątrz planszy (nie ucięte przez overflow), a last-move/check/legal-dest mają mieć kolory z `chessground.brown.css`; weryfikacja w Task 5.

---

### Task 1: Migracja na `@lichess-org/chessground` i konfiguracja planszy jak Lichess

**Files:**
- Modify: `package.json`, `package-lock.json`
- Modify: `src/main.ts:1-6`, `src/main.ts:210-240`, `src/main.ts:616-634`
- Modify: `src/styles.css` (coordinates inside board, board-frame overflow)

**Interfaces:**
- Consumes: istniejące `compat.chessgroundDests`, `Api`, `Dests`, `Key`.
- Produces: plansza na `@lichess-org/chessground` z `coordinates`, `highlight`, `movable.showDests`, `draggable.showGhost`, `drawable`, `disableContextMenu`, `touchIgnoreRadius`, `jsHover`.

- [ ] **Step 1: Zamień zależność**

```powershell
npm uninstall chessground
npm install @lichess-org/chessground@10.5.0
```

- [ ] **Step 2: Zaktualizuj importy w `src/main.ts`**

```ts
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Dests, Key } from '@lichess-org/chessground/types';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
```

- [ ] **Step 3: Ustaw konfigurację planszy jak w Lichessie**

W obu miejscach (`setBoard` i inicjalizacji `Chessground`) ustaw:

```ts
coordinates: true,
coordinatesOnSquares: false,
disableContextMenu: true,
touchIgnoreRadius: 0,
jsHover: /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent),
highlight: { lastMove: true, check: true },
movable: {
  free: false,
  color: movable ? nextPosition.turn : 'both',
  dests: movable ? compat.chessgroundDests(nextPosition) : new Map(),
  showDests: true,
  events: { after: onBoardMove },
},
draggable: { enabled: movable, showGhost: true },
drawable: { enabled: true, visible: true, eraseOnMovablePieceClick: true, defaultSnapToValidMove: true },
premovable: { enabled: false },
```

(przy inicjalizacji analogicznie, z `canMove`/`position`).

- [ ] **Step 4: Dodaj CSS współrzędnych wewnątrz planszy i pozwól glifom wychodzić poza planszę**

W `src/styles.css`:
- zmień `.board-frame` na `overflow: visible;` (glify na krawędzi mają wystawać jak w Lichessie; zaokrąglenie ramki zostaje),
- dodaj reguły dla `.cg-wrap coords` jak w Lichessie (`_coords-in`): pozycja absolute, flex, `color: #fff`, `text-shadow: 0 1px 2px #000`, `font-weight: 700`, `pointer-events: none`, `font-size: clamp(8px, 1.7vw, 12px)`;
- `.cg-wrap coords.ranks { top: 1px; right: 0; left: auto; width: 0.8em; height: 100%; flex-flow: column-reverse; }`, `.cg-wrap coords.ranks.black { flex-flow: column; }`;
- `.cg-wrap coords.files { bottom: 0; left: 0; width: 100%; height: 1.4em; flex-flow: row; text-align: left; }`, `.cg-wrap coords.files.black { flex-flow: row-reverse; }`, `.cg-wrap coords.files coord { padding-left: 4px; }`.

- [ ] **Step 5: Zweryfikuj build i testy**

Run: `npm run check`
Expected: build TypeScript i wszystkie testy przechodzą (bez zmian w logice testów).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/main.ts src/styles.css
git commit -m "feat: use lichess chessground with lichess-like board config"
```

---

### Task 2: Model glifów, wykrywanie mata i SVG/stackowanie Lichessa

**Files:**
- Modify: `src/chess/board-glyph.ts`
- Modify: `tests/board-glyph.test.ts`
- Modify: `src/session/move-history.ts`
- Modify: `tests/move-history.test.ts`

**Interfaces:**
- Consumes: `positionFromFen`, `applyUci` z `src/chess/position.ts`; `glyphToSvg`, `endgameGlyphs` z `@lichess-org/chessground/glyph`; `DrawShape` z `@lichess-org/chessground/draw`.
- Produces:
  - `type BoardGlyphKind = 'blunder' | 'correct' | 'incorrect' | 'checkmate'`
  - `type BoardGlyph = { square: Key; kind: BoardGlyphKind }`
  - `const MAX_BOARD_GLYPHS_PER_SQUARE = 4`
  - `glyphKindForMove(kind: BoardGlyphKind, positionAfterMove: Chess): BoardGlyphKind`
  - `boardGlyphPosition(square: Key, orientation: 'white' | 'black'): { column: number; row: number }`
  - `stackedBoardGlyphs(glyphs: readonly BoardGlyph[]): Array<BoardGlyph & { stack: number }>`
  - `boardGlyphSvg(kind: BoardGlyphKind, stack: number): string`
  - `boardGlyphShapes(glyphs: readonly BoardGlyph[], hintSquare?: Key): DrawShape[]`
  - `MoveFrame.glyph?: BoardGlyphKind` (w praktyce `blunder | correct | checkmate`) i wyliczanie go przez `glyphKindForMove`.

- [ ] **Step 1: Dopisz testy w `tests/board-glyph.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  boardGlyphPosition,
  boardGlyphShapes,
  boardGlyphSvg,
  glyphKindForMove,
  stackedBoardGlyphs,
} from '../src/chess/board-glyph';
import { applyUci, positionFromFen } from '../src/chess/position';

describe('board glyph positioning', () => {
  // existing test kept unchanged
});

describe('checkmate glyph resolution', () => {
  it('returns checkmate for a mating position and keeps the base kind otherwise', () => {
    const mating = positionFromFen('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2');
    applyUci(mating, 'd8h4');
    expect(glyphKindForMove('correct', mating)).toBe('checkmate');

    const quiet = positionFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    applyUci(quiet, 'e2e4');
    expect(glyphKindForMove('correct', quiet)).toBe('correct');
  });
});

describe('Lichess glyph stacking', () => {
  it('stacks multiple glyphs on one square and caps them at four', () => {
    const glyphs = [
      { square: 'e4', kind: 'correct' as const },
      { square: 'd5', kind: 'blunder' as const },
      { square: 'e4', kind: 'checkmate' as const },
      { square: 'e4', kind: 'incorrect' as const },
      { square: 'e4', kind: 'blunder' as const },
      { square: 'e4', kind: 'correct' as const },
      { square: 'd5', kind: 'correct' as const },
    ];
    expect(stackedBoardGlyphs(glyphs).map(({ square, kind, stack }) => ({ square, kind, stack })))
      .toEqual([
        { square: 'e4', kind: 'correct', stack: 0 },
        { square: 'd5', kind: 'blunder', stack: 0 },
        { square: 'e4', kind: 'checkmate', stack: 1 },
        { square: 'e4', kind: 'incorrect', stack: 2 },
        { square: 'e4', kind: 'blunder', stack: 3 },
        { square: 'd5', kind: 'correct', stack: 1 },
      ]);
  });

  it('uses Lichess SVG colors and distinct stack offsets', () => {
    expect(boardGlyphSvg('blunder', 0)).toContain('#df5353');
    expect(boardGlyphSvg('correct', 0)).toContain('#22ac38');
    expect(boardGlyphSvg('incorrect', 0)).toContain('#df5353');
    expect(boardGlyphSvg('checkmate', 0)).toContain('#df5353');
    expect(boardGlyphSvg('checkmate', 1)).not.toBe(boardGlyphSvg('checkmate', 0));
  });

  it('builds customSvg auto shapes in Lichess stack order and keeps the hint shape', () => {
    const shapes = boardGlyphShapes(
      [
        { square: 'e4', kind: 'correct' },
        { square: 'e4', kind: 'checkmate' },
      ],
      'd4',
    );
    expect(shapes).toHaveLength(3);
    expect(shapes[0]?.customSvg?.html).toBe(boardGlyphSvg('checkmate', 1));
    expect(shapes[1]?.customSvg?.html).toBe(boardGlyphSvg('correct', 0));
    expect(shapes[2]).toEqual({
      orig: 'd4',
      brush: 'yellow',
      modifiers: { hilite: true },
    });
  });
});
```

- [ ] **Step 2: Uruchom testy, żeby zobaczyć FAIL**

Run: `npm test -- tests/board-glyph.test.ts`
Expected: FAIL (brak nowych eksportów).

- [ ] **Step 3: Zaimplementuj helpery w `src/chess/board-glyph.ts`**

```ts
import type { DrawShape } from '@lichess-org/chessground/draw';
import { endgameGlyphs, glyphToSvg } from '@lichess-org/chessground/glyph';
import type { Key } from '@lichess-org/chessground/types';
import type { Chess } from 'chessops/chess';

export type BoardGlyphKind = 'blunder' | 'correct' | 'incorrect' | 'checkmate';
export type BoardGlyph = { square: Key; kind: BoardGlyphKind };
export const MAX_BOARD_GLYPHS_PER_SQUARE = 4;

const glyphs = glyphToSvg(MAX_BOARD_GLYPHS_PER_SQUARE);
const endgames = endgameGlyphs(MAX_BOARD_GLYPHS_PER_SQUARE);

export function glyphKindForMove(kind: BoardGlyphKind, positionAfterMove: Chess): BoardGlyphKind {
  return positionAfterMove.isCheckmate() ? 'checkmate' : kind;
}
// boardGlyphPosition unchanged
export function stackedBoardGlyphs(glyphs: readonly BoardGlyph[]): Array<BoardGlyph & { stack: number }> { /* group per square, cap at 4, preserve input order */ }
export function boardGlyphSvg(kind: BoardGlyphKind, stack: number): string {
  if (kind === 'checkmate') return endgames.mate(stack);
  const key = kind === 'blunder' ? '??' : kind === 'correct' ? '✓' : '✗';
  const render = glyphs[key];
  if (!render) throw new Error(`Missing glyph ${key}`);
  return render(stack);
}
export function boardGlyphShapes(glyphs: readonly BoardGlyph[], hintSquare?: Key): DrawShape[] {
  const shapes: DrawShape[] = stackedBoardGlyphs(glyphs)
    .map((glyph) => ({ orig: glyph.square, customSvg: { html: boardGlyphSvg(glyph.kind, glyph.stack) } }))
    .reverse();
  if (hintSquare) shapes.push({ orig: hintSquare, brush: 'yellow', modifiers: { hilite: true } });
  return shapes;
}
```

- [ ] **Step 4: Zaktualizuj `src/session/move-history.ts`**

`MoveFrame.glyph` zmień na `BoardGlyphKind` (import typu). W `addLine` po `applyUci` ustaw:
- blunder frame: `glyph: glyphKindForMove('blunder', position)`,
- każdy ruch `index % 2 === 0`: `glyph: glyphKindForMove('correct', position)`,
- w fazie `complete` po ruchu profilaktycznym: `glyph: glyphKindForMove('correct', position)`.

- [ ] **Step 5: Dopisz test w `tests/move-history.test.ts` dla mata**

```ts
it('marks a mating solution move with the checkmate glyph', () => {
  const matePuzzle: Puzzle = {
    ...puzzle,
    start: {
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
      blunderUci: 'g2g4',
    },
    tree: { lines: [{ id: 'mate', moves: ['d8h4'] }] },
    prophylaxisUci: 'e2e3',
  };
  const started = playBlunder(answerDiagnosis(createSession(matePuzzle), 'balanced', matePuzzle.diagnosis));
  const result = submitTreeMove(started, matePuzzle, 'd8h4');
  expect(result.kind).toBe('correct');
  expect(moveHistory(matePuzzle, result.state).at(-1)?.glyph).toBe('checkmate');
});
```

- [ ] **Step 6: Uruchom testy**

Run: `npm test -- tests/board-glyph.test.ts tests/move-history.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/chess/board-glyph.ts tests/board-glyph.test.ts src/session/move-history.ts tests/move-history.test.ts
git commit -m "feat: add lichess glyph svg rendering and checkmate detection"
```

---

### Task 3: Podłączenie glifów SVG i mata do planszy oraz notacji

**Files:**
- Modify: `src/main.ts`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: `BoardGlyph`, `BoardGlyphKind`, `boardGlyphShapes`, `glyphKindForMove` z Task 2.
- Produces: `glyphMarkup(kind: BoardGlyphKind)`, `glyphForMove(moveUci, kind, positionAfterMove)`, `glyphForAttempt(before, moveUci, kind)`; `ground.setAutoShapes(boardGlyphShapes(...))`; brak `.board-glyph` w DOM.

- [ ] **Step 1: Zaktualizuj importy i typy w `src/main.ts`**

Zastąp import z `board-glyph` przez:

```ts
import {
  boardGlyphShapes,
  glyphKindForMove,
  type BoardGlyph,
  type BoardGlyphKind,
} from './chess/board-glyph';
```

`failedMove` zmień na `{ phase: 'tree' | 'prophylaxis'; notation: string; kind: BoardGlyphKind } | undefined`.

- [ ] **Step 2: Zaktualizuj `glyphMarkup`, `glyphForMove`, usuń `renderBoardGlyph`**

- `glyphMarkup(kind: BoardGlyphKind)` ma mapę:
  ```ts
  const glyphs = {
    blunder: { symbol: '??', label: 'Blunder' },
    correct: { symbol: '✓', label: 'Correct' },
    incorrect: { symbol: '✕', label: 'Incorrect' },
    checkmate: { symbol: '#', label: 'Checkmate' },
  };
  ```
- `glyphForMove(moveUci: string, kind: BoardGlyphKind, positionAfterMove: ReturnType<typeof positionFromFen>): BoardGlyph` używa `glyphKindForMove(kind, positionAfterMove)`.
- dodaj `glyphForAttempt(before, moveUci, kind)`: klonuje pozycję, `applyUci`, zwraca `glyphForMove(moveUci, kind, after)`.
- usuń `renderBoardGlyph` (glify są teraz w SVG Chessgrounda).

- [ ] **Step 3: Zaktualizuj wszystkie miejsca tworzenia glifów**

- `resumedGlyph(selected, state, displayedPosition)` — używa `glyphForMove(moveUci, kind, displayedPosition)`; wywołanie w `setPuzzle` po wyliczeniu `position`.
- `handleGiveUp`, `handlePlayBlunder`, `handleSelectLine`: przekaż pozycję po ruchu (już jest `position` po `applyUci`/`positionAfterBlunder`).
- `handleBoardMove`:
  - błędny ruch w `tree`: `const glyph = glyphForAttempt(beforeMove, moveUci, 'incorrect'); boardGlyph = glyph; failedMove = { phase: 'tree', notation, kind: glyph.kind };`
  - poprawny ruch w `tree`: po `applyUci(nextPosition, moveUci)` ustaw `boardGlyph = glyphForMove(moveUci, 'correct', nextPosition)`.
  - błędny/poprawny w `prophylaxis`: analogicznie `glyphForAttempt` / `glyphForMove` z `nextPosition`, `failedMove.kind`.
- `renderLineMoves`: po `applyUci(cursor, moveUci)` wylicz `kind = index < playedCount && index % 2 === 0 ? glyphKindForMove('correct', cursor) : undefined` i użyj `glyphMarkup(kind)`.
- `renderBlunderMove`: po `applyUci` na kopii startu wylicz `glyphKindForMove('blunder', after)` i użyj w `glyphMarkup`.
- `renderFailedMove` i gałąź w `renderMoveTree` używają `glyphMarkup(failedMove.kind)`.

- [ ] **Step 4: Rysuj glify przez Chessground `autoShapes`**

W `render()` zastąp wywołanie:

```ts
ground?.setAutoShapes(boardGlyphShapes(
  displayedGlyph ? [displayedGlyph] : [],
  hintedSquare && !reviewing ? hintedSquare : undefined,
));
```

Usuń `${renderBoardGlyph(displayedGlyph)}` z `.board-frame`.

- [ ] **Step 5: CSS glifów**

Usuń z `src/styles.css` reguły `.board-glyph`, `.board-glyph.is-blunder`, `.board-glyph.is-incorrect`, `.board-glyph.is-correct`. Dodaj:

```css
.move-glyph.is-checkmate {
  color: #f27776;
}
```

- [ ] **Step 6: Zweryfikuj testy i build**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/main.ts src/styles.css
git commit -m "feat: render lichess svg glyphs via chessground auto shapes"
```

---

### Task 4: Usunięcie zbędnych tekstów, tytułu i stopki

**Files:**
- Modify: `src/main.ts`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: istniejący `renderPhaseSteps`, `renderPhase`, `render`.
- Produces: brak `YOUR SESSION`, `Calculate`/`Summary` (nagłówek karty), `01 / 04`, `CURRENT PUZZLE`, `Puzzle`/`No puzzle available`, `.demo-disclaimer`, `<footer>`; rating nad planszą po prawej; `Calculate` zostaje jako etykieta kroku fazy.

- [ ] **Step 1: Posprzątaj markup w `src/main.ts`**

- Usuń `<div class="session-card-heading">...</div>` (eyebrow `YOUR SESSION`, `h2 Calculate/Summary`, `.phase-index`) i wywołanie `phaseNumber` (usuń funkcję `phaseNumber`, jeśli nieużywana).
- W `.puzzle-heading` zostaw tylko `<span id="puzzle-rating" class="rating-pill">...`; usuń eyebrow `CURRENT PUZZLE` i `h2#puzzle-title`. Usuń `puzzleTitle` i aktualizację `#puzzle-title` w `render()`.
- Usuń `<p class="demo-disclaimer">...</p>`.
- Usuń `<footer>...</footer>`.
- Nie ruszaj komunikatu w fazie diagnozy ani etykiet kroków faz (`Assessment`, `Blunder`, `Calculate`, `Prevent`).

- [ ] **Step 2: Posprzątaj CSS w `src/styles.css`**

Usuń nieużywane reguły: `.demo-disclaimer`, `footer`, `footer` w media query, `.session-card-heading`, `.session-card-heading h2`, `.session-card-heading .eyebrow`, `.phase-index`, `.puzzle-heading h2`, `.puzzle-heading .eyebrow`. Dostosuj `.puzzle-heading` tak, by rating był wyrównany do prawej (`justify-content: flex-end; margin: 0 0 13px;`) i nie wymagał pustego nagłówka.

- [ ] **Step 3: Zweryfikuj build i testy**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/main.ts src/styles.css
git commit -m "refactor: remove redundant session headings, puzzle title and footer"
```

---

### Task 5: Weryfikacja jak Lichess, dokumentacja i przegląd planu

**Files:**
- Modify: `README.md` (opis prototypu/planszy, jeśli trzeba)
- Modify: `docs/superpowers/specs/2026-12-27-board-glyphs-ui-design.md` (jeśli weryfikacja coś skoryguje)
- Opcjonalnie: `plans/specyfikacja-i-plan-wdrożenia-puzzlo.md` (wnioski do planu)

**Interfaces:**
- Consumes: wynik Task 1-4.
- Produces: raport weryfikacji i propozycje dalszych kroków.

- [ ] **Step 1: Uruchom pełną weryfikację**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 2: Sprawdź planszę w przeglądarce (dev/preview)**

Uruchom `npm run dev` i zweryfikuj:
- rysowanie planszy (motyw brown + bierki cburnett z pakietu Lichessa),
- współrzędne wewnątrz planszy na krawędzi, czytelne na obu orientacjach,
- ruszanie bierek przez przeciąganie i klikanie, animacje, brak premove'ów,
- podświetlanie legalnych ruchów/bic po wybraniu bierki,
- podświetlenie ostatniego ruchu i szacha,
- rysowanie strzałek/kółek prawym przyciskiem (drawable) i ich czyszczenie,
- glify `??`, `✓`, `✗`, `#`: większe SVG, czerwony `#` na macie, stackowanie wielu glifów na polu, brak przycinania na krawędziach,
- brak usuniętych tekstów, tytułu, noty i stopki; rating widoczny nad planszą; krok `Calculate` nadal w krokach faz.

- [ ] **Step 3: Zaktualizuj README/design i zapisz wnioski do planu**

Krótko opisz w README obecny stan planszy (oficjalny chessground + glify SVG jak Lichess), jeśli opis wymaga aktualizacji. Zaktualizuj design, jeśli weryfikacja wykryła różnice. w `plans/specyfikacja-i-plan-wdrożenia-puzzlo.md` lub w raporcie końcowym wskaż, co w planie wymaga zmiany (np. status kroków, kolejność prac, następne funkcje).

- [ ] **Step 4: Commit**

```bash
git add README.md docs plans
git commit -m "docs: verify lichess board behavior and update notes"
```
