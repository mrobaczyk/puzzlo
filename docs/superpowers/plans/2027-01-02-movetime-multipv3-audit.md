# Audyt pełnego zbioru: `movetime 3000`, `MultiPV=3` — 2027-01-02

## Zakres

- **4367 zadań**, wszystkie linie (główne i boczne), ruch profilaktyczny, diagnoza, cel oraz ocena końcowa linii.
- Silnik: Stockfish dev, `Threads=1`, `Hash=128`, `MultiPV=3`, `go movetime 3000`.
- Unikalne pozycje FEN: **19 959** (cache współdzielonych prefiksów i końcówek).
- Weryfikacja unikalności sprawdza wszystkie linie alternatywne z `MultiPV=3` (nie tylko `PV2`).
- 24 procesy, ~**7,9 analizy/s**, czas ścienny ~**40–45 min**.
- Raport lokalny: `build-data/expansion/movetime-mpv3-audit/report.json`.

## Wynik

- **PASS: 4198 / 4367 (96,13%)**
- **FAIL: 169**
  - istniejące zadania: **5** nie przeszło,
  - nowe zadania: **164** nie przeszło,
  - w tym **2** mają problem wyłącznie w linii bocznej (`branch-*`).

## Przyczyny (liczba wystąpień)

| Powód | Liczba |
|---|---:|
| `solver-move-not-unique` | 92 |
| `prophylaxis-second-move-not-bad` | 63 |
| `diagnosis-mismatch` | 31 |
| `prophylaxis-not-unique` | 14 |
| `solver-advantage-before-blunder` | 7 |
| `prophylaxis-below-threshold` | 7 |
| `goal-ambiguous` | 4 |
| `draw-move-not-unique` | 4 |
| `final-eval-too-low` | 3 |
| `final-eval-out-of-range` | 3 |

## Czyszczenie po audycie

- Usunięto **167 zadań** (169 FAIL minus 2 zadania z problemem wyłącznie w linii bocznej).
- Dla `dzDPL` i `ilmxl` usunięto tylko wadliwą gałąź `branch-2`; linie główne zostały.
- Stan po czyszczeniu: **4200 zadań** (3599 win / 601 draw), **793 multi-line**, **5139 linii**, wszystkie 73 motywy pokryte.
- Lista ID i powodów pozostaje w `build-data/expansion/movetime-mpv3-audit/report.json`.
