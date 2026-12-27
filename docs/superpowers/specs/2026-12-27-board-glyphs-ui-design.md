# Puzzlo — plansza i glify jak Lichess + porządek w UI

## Cel

Zachowanie i wygląd planszy mają być jak najbliższe Lichessowi: rysowanie planszy, przesuwanie bierek, podświetlanie legalnych ruchów, współrzędne oraz glify. Glify mają być więszke i rysowane jako SVG Lichessa, z układaniem wielu glifów na jednym polu. Każdy ruch kończący partię matem ma dostać czerwony glif `#`. Z UI znikają nieużyteczne teksty i stopka.

## Zakres

### 1. Migracja planszy na `@lichess-org/chessground`

- Zamieniamy zależność `chessground` 9.2.1 na `@lichess-org/chessground` 10.5.0 (oficjalny pakiet Lichessa).
- Aktualizujemy importy (`Chessground`, typy `Api`, `Dests`, `Key`) oraz importy CSS do zasobów nowego pakietu (`chessground.base.css`, `chessground.brown.css`, `chessground.cburnett.css`).
- Konfiguracja planszy jak w Lichessie:
  - `coordinates: true` i współrzędne na krawędzi planszy, wewnątrz pól (białe z cieniem, jak w Lichessie),
  - `highlight: { lastMove: true, check: true }`,
  - `movable.showDests: true` (podświetlanie legalnych ruchów i bić),
  - `disableContextMenu: true`, `touchIgnoreRadius: 0`, `jsHover` dla Safari,
  - `draggable.showGhost: true`, przeciąganie i klikanie jak w Lichessie,
  - `drawable` włączone: rysowanie strzałek i kółek (m.in. prawym przyciskiem) oraz wspólna warstwa `autoShapes` dla glifów i podpowiedzi,
  - animacje ruchów bez zmian (180 ms),
  - bez premove'ów (puzzle ich nie używają).
- Logika sesji, walidacja ruchów i dane zadań pozostają bez zmian.

### 2. Glify planszowe w stylu Lichessa

- Używamy modułu `@lichess-org/chessground/glyph`:
  - `glyphToSvg(4)` dla `??` (blunder), `✓` (poprawny ruch), `✗` (błędny ruch),
  - `endgameGlyphs(4).mate` dla czerwonego `#` (checkmate).
- Glify rysujemy przez `drawable.autoShapes` / `customSvg` Chessgrounda, tak jak Lichess (SVG w warstwie nad bierkami, z cieniem i skalowaniem do pola).
- Obsługujemy wiele glifów na jednym polu: do 4 glifów, układane od prawej do lewej wzdłuż górnej krawędzi pola (stack `0..3`), zgodnie z `glyphToSvg(maxGlyphs)`.
- Typ `BoardGlyph` dostaje rodzaj `checkmate`. Wykrywanie mata jest scentralizowane w jednym helperze na podstawie pozycji po ruchu (`position.isCheckmate()`), z najwyższym priorytetem nad `blunder`/`correct`/`incorrect`.
- `#` pojawia się na każdym ruchu dającym mata: na planszy, w historii ruchów i w glifach przy notacji ruchów.
- Podpowiedź (żółte podświetlenie pola startowego) nadal działa i jest łączona z glifami w tej samej liście `autoShapes`.

### 3. Usunięcie zbędnych tekstów i stopki

- Znika cały nagłówek karty sesji: `YOUR SESSION`, `Calculate`/`Summary`, `01 / 04`.
- Znika nagłówek nad planszą: `CURRENT PUZZLE` oraz tytuł `Puzzle` / `No puzzle available`; zostaje sam rating, przeniesiony nad planszę do prawej.
- Znika nota pod planszą (w obu wariantach: handcrafted i Lichess game) wraz z klasą `.demo-disclaimer`.
- Znika stopka (`<footer>` i jej style).
- Znikają etykiety `Current` w aktywnym kroku fazy (wystarcza zielona ramka) oraz powtarzające się nagłówki `PHASE 1 / 4`…`PHASE 4 / 4` w treści fazy.
- Znikają liczniki `Mistakes` i `Hints` pod feedbackiem.
- `View solution` jest usunięty jako duplikat `Give up`: `Give up` kończy podejście i pokazuje pełne rozwiązanie wraz z ruchem profilaktycznym i linkiem do Lichessa.
- Przyciski `Hint` i `Give up` są w jednej linii w kontenerze `.session-actions`.
- Zostają: topbar z logo i licznikiem ukończonych, rating, plansza, nawigacja ruchów, kroki faz (w tym etykieta `Calculate`), treść fazy, przyciski, feedback.
- Porządkujemy nieużywane już style CSS.

## Podejście i alternatywy

Wybrana została migracja na `@lichess-org/chessground` 10.5.0, bo to dosłownie biblioteka używana przez Lichessa i daje spójne rysowanie planszy, ruch bierek, podświetlenia oraz gotowe SVG glifów i ich stackowanie.

Odrzucone:
- zostanie na `chessground` 9.2.1 i ręczne odtworzenie SVG/stackowania — starsze zachowanie planszy i więcej własnego kodu,
- tylko powiększenie obecnych kółek CSS — brak układania wielu glifów i zachowania jak Lichess.

## Testy i weryfikacja

- Testy jednostkowe: pozycjonowanie glifów, wykrywanie mata (helper), grupowanie/stackowanie glifów na polu, historia ruchów z glifem `checkmate`.
- `npm run check` (build TypeScript + testy).
- Ręczna weryfikacja w przeglądarce: rysowanie planszy, przesuwanie i highlight ruchów, współrzędne, glify `??`, `✓`, `✗`, `#`, układanie glifów, brak usuniętych tekstów i stopki.
