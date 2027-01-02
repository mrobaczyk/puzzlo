# Czyszczenie po audycie i uzupełnienie braków — 2027-01-01

## Głębsza weryfikacja 291 zadań z audytu `movetime 3000`

- `depth 22` (`MultiPV=2`, 16 workerów): z 291 zadań przeszło **73** (fałszywe alarmy z krótszego wyszukiwania), zostało 218.
- `depth 24` na 218 pozostałych: przeszło kolejne **23**, zostało **195** trwałych problemów.
- Podział 195 trwałych problemów:
  - **186 zadań** odrzuconych (w tym 4 istniejące: `IzAUb`, `11fKP`, `00BCa`, `00MQl`),
  - **9 zadań** miało problem wyłącznie w linii bocznej — usunięto tylko wadliwe gałęzie (`branch-*`), zostawiając poprawną linię główną (m.in. `W5ezP`, `mPwsC`, `1Suin`, `9bKBu`, `eg6pO`, `etEfm`, `lio7G`, `lIwlY`, `lkuEj`).
- Po czyszczeniu: **3951 zadań** (172 istniejące + 3779 rozwiniętych).

## Uzupełnienie braków

- Zwiększono kwoty selekcji (560/motyw, 5000 generic) → **3677** nowych kandydatów.
- Pipeline `depth 16`: quick pass 549 → verify **456** → linie boczne 456 → historia PGN 456/456.
- Po odfiltrowaniu 3 duplikatów istniejących ID: **453** nowe zadania dodane do tymczasowego zbioru.
- Dodatkowa weryfikacja zamienników:
  - `movetime 3000`: **429 / 456** PASS,
  - `depth 22`: **428 / 456** PASS,
  - łącznie odrzucono **32** zamienniki, przyjęto **421**.
- Wynik końcowy po usunięciu 5 starych ręcznych `lichess-tactic-*` i deduplikacji linii o tym samym/zawierającym się ciągu ruchów rozwiązującego (m.in. `zUEZB`): **4367 zadań** (3725 win / 642 draw), **823 multi-line** (18,8%), **5344 linii**, wszystkie 73 motywy pokryte; wszystkie zadania mają 5-znakowe ID Lichess i `source: 'lichess-game'`.
- Liczba bierek w selektorze liczona jest w pozycji startowej zadania (przed blunderem), żeby nie było rozjazdu typu `zUEZB`: 6 bierek w Assess, 5 po blunderze.
- 4 istniejące odrzucone zadania są wykluczone w `src/data/puzzles.ts`; gałąź `W5ezP/branch-2` jest usunięta.
