# Audyt zbioru Stockfishem `movetime 3000` — 2027-01-01

## Zakres

- **4137 zadań**, wszystkie linie (główne i boczne), ruch profilaktyczny, diagnoza, cel, końcowa ocena linii
- silnik: Stockfish dev, `Threads=1`, `Hash=128`, `MultiPV=2`, `go movetime 3000`
- unikalne pozycje FEN: **20 379** (cache współdzielonych prefiksów i końcówek)
- 24 procesy robocze na 24 wątkach logicznych, ok. **7,9 analizy/s**, czas ścienny **~42–45 min** (równowartość ~17 h na jednym rdzeniu)
- raport lokalny: `build-data/expansion/movetime-audit/report.json`
- analizy w cache: `build-data/expansion/movetime-audit/analyses.jsonl`

## Wynik

- **PASS: 3846 / 4137 (92,97%)**
- **FAIL: 291**
  - istniejące 176 zadań: **7** nie przeszło przy mocniejszych progach / `movetime`
  - nowe 3961 zadań: **284** nie przeszło
  - w tym **16** zadań ma problem wyłącznie w linii bocznej (`branch-*`), a linia główna przechodzi
  - **275** zadań ma problem w linii głównej lub w kryteriach zadania (profilaktyka/diagnoza/cel)

## Przyczyny (liczba wystąpień)

| Powód | Liczba |
|---|---:|
| `solver-move-not-unique` | 150 |
| `prophylaxis-second-move-not-bad` | 93 |
| `diagnosis-mismatch` | 92 |
| `solver-advantage-before-blunder` | 33 |
| `prophylaxis-below-threshold` | 33 |
| `prophylaxis-not-unique` | 23 |
| `draw-move-not-unique` | 9 |
| `goal-ambiguous` | 8 |
| `final-eval-out-of-range` | 4 |
| `prophylaxis-mismatch` | 3 |
| `blunder-too-small` | 3 |
| `final-eval-too-low` | 2 |

## Obserwacje

- Najczęstsze różnice między `depth 16` a `movetime 3000` to znalezienie przez dłuższe wyszukiwanie drugiego dobrego ruchu (`solver-move-not-unique`), drugiego ruchu profilaktycznego w granicach progu oraz przesunięcia diagnozy przy granicy `±150 cp`.
- Zgodnie z planem nie usunąłem automatycznie żadnego zadania; lista `failures` w raporcie zawiera ID i powody do decyzji człowieka.
- Audyt można wznowić / powtórzyć: `npm run expand:puzzles -- audit-corpus` (cache analiz jest wznawialny, a bez zmian w cache ponowna ewaluacja trwa kilka sekund).
