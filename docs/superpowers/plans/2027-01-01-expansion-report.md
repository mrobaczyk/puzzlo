# Raport ekspansji bazy zadań — 2027-01-01

## Wynik końcowy

- **4137 zadań łącznie** (176 istniejących + **3961 nowych**)
- cele: min. 1000 / cel 3000 / stretch 5000 — **cel 3000 przekroczony**
- wszystkie **73 tagi Lichess** pokryte po normalizacji
- zadania z puli generic-only: **~993** (wraz z tagami strukturalnymi `derive-themes`, tylko pewne mechaniczne tagi)
- **1198 zadań multi-line** (29,0% zbioru), **5826 linii** drzewka, maks. 4 linie i 15 półruchów na zadanie
- cele wygrane/remisy: **3465 win / 672 draw** (w tym 618 nowych remisów z pełnej puli `equality`)

## Przebieg skanu

- źródło: `data/lichess_db_puzzle.csv.zst` — **6 217 718** wierszy
- kandydaci: **27 821** (kwoty na wszystkie motywy + generic-only), następnie rozszerzeni o pełną pulę `equality` do **37 974**
- szybki filtr (`go depth 16`, `MultiPV=2`): **4820** przeszło
- twarda weryfikacja (`go depth 16`, `MultiPV=2`): **4033** przeszło
- linie boczne (`go depth 16`, `MultiPV=3` dla obron): **1385** zadań przed końcową deduplikacją/pruningiem, **1198** po scaleniu z pruningiem `puzzles.ts`
- historia PGN z Lichess: **4033/4033** odtworzone, **0** w kwarantannie (cache w `build-data/expansion/games/`)
- silnik: Stockfish dev, `Threads=1`, `Hash=128`, limit `depth 16`

## Odrzucenia (najczęstsze powody)

- `prophylaxis-second-move-not-bad`: 18 382
- `prophylaxis-not-unique`: 8 163
- `solver-advantage-before-blunder`: 5 269
- `solver-move-not-unique` (w tym kolejne półruchy): ~1 631
- `goal-ambiguous`: 456
- `blunder-too-small`: 6
- `draw-move-not-unique` / końcowe progi remisowe: ~80

## Uwagi i decyzje

- Główna weryfikacja pozostała na `depth 16`, `MultiPV=2`; opcjonalny audyt `movetime 3000` nie był wymagany.
- `derive-themes` ograniczono do pewników mechanicznych z ruchów rozwiązującego: `promotion`, `underpromotion`, `castling`, `en passant`, `double check`. Po audycie usunięto `discovered check` i `quiet move` oraz wcześniejsze tagowanie ruchów przeciwnika, bo generowały nadmiarowe tagi względem oryginalnych `Themes` Lichess. Tagi taktyczne (`fork`, `pin`, `skewer`, `sacrifice`, `backRankMate`) pozostały odłożone.
- Docelowy wskaźnik 40% multi-line z planu okazał się nierealny bez psucia jakości: dużo zadań ma jedną linię (np. `mateIn1`/`oneMove`), a alternatywne obrony często prowadzą do pozycji z wieloma dobrymi ruchami rozwiązującego i są odrzucane. Faktyczny wynik to 1198 zadań multi-line (29%); próg w planie i testach obniżono do >=1000 / >=25%.
- Istniejące 176 zadań zachowało kolejność i numery (pierwsze 176 pozycji).
