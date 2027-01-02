# Ekspansja bazy zadań Puzzlo — projekt

## Cel

Zwiększyć lokalny zbiór z **176** zadań do **3000** zadań łącznie (twarde minimum: **1000**, cel rozciągnięty: **5000**, jeśli PGN i scalenie pójdą gładko) przez pełny skan bazy Lichess (`data/lichess_db_puzzle.csv.zst`, **6 217 718** wierszy, **73** tagi motywów) bez zawężania do `mateIn5`/`veryLong`.

Każde nowe zadanie musi przejść:

1. taną selekcję kandydatów z pełnej bazy (wszystkie motywy, z kwotami pokrycia),
2. dwustopniową weryfikację Stockfishem z `MultiPV = 2` (`go depth 16`: szybki filtr + twarda weryfikacja),
3. dopisanie zweryfikowanych **bocznych linii** (alternatywne obrony przeciwnika) po wyborze zadania,
4. odtworzenie historii partii z PGN Lichess,
5. scalenie z istniejącym zbiorem bez psucia zapisu postępu i ukrytych testów `/test1`–`/test8`.

## Poza zakresem

- zmiany UI, wyglądu planszy i przebiegu faz,
- shardy, manifest, GitHub Releases i PWA (osobny etap skalowania),
- obsługa wielu akceptowanych ruchów w jednym węźle,
- usuwanie istniejących 176 zadań bez osobnej decyzji,
- ręczne zadania testowe `/test1`–`/test8`.

## Ograniczenia i zasady

- Kontrakt danych bez zmian (`src/domain/puzzle.ts`): `id`, `rating`, `themes`, `source`, `sourceGameUrl`, `goal`, `diagnosis`, `start.fen`, `start.blunderUci`, `start.historyUci`, `tree.lines`, `prophylaxisUci`, `hints`, `prophylaxisHints`.
- `start.fen` to pozycja **przed** błędem, `start.blunderUci` to pierwszy ruch z wiersza Lichess, linie drzewka zaczynają się od ruchu rozwiązującego.
- Nie używamy filtra tematycznego typu `mateIn5`; pokrywamy wszystkie 73 tagi Lichess (rdzenne `mate` mapujemy na `checkmate` w etykietach, ale tag `mate` liczy się do pokrycia).
- W pełnej bazie **0** wierszy ma puste `Themes`, ale **2 458 416** (39,5%) ma wyłącznie tagi generyczne/fazowe/długościowe (`endgame`, `middlegame`, `opening`, `short`, `long`, `veryLong`, `oneMove`, `mate`, `mateIn1`–`mateIn5`, `crushing`, `advantage`, `equality`, `defensiveMove`, `master`, `masterVsMaster`, `superGM`, końcówki materiałowe) bez konkretnego motywu taktycznego. Dlatego osobny pool „generic-only” wchodzi do selekcji, a brakujące tagi wyliczamy deterministycznie skryptem `derive-themes` z pozycji i linii (bez zgadywania niepewnych motywów).
- Weryfikacja silnikiem: `go depth 16` z `MultiPV = 2` zarówno dla szybkiego filtru, jak i twardej weryfikacji; analiza obron do linii bocznych `go depth 16` z `MultiPV = 3` (kontynuacja ruchów rozwiązującego nadal `depth 16`, `MultiPV = 2`). Opcjonalny audyt końcowy może użyć `go movetime 3000`, ale nie jest wymagany do przyjęcia zadania.
- Progi produktowe pozostają z istniejącej specyfikacji (`docs/superpowers/plans/specyfikacja-i-plan-wdrożenia-puzzlo.md` §2): diagnoza `±150 cp`, wygrana pozycyjna `PV1 >= +300 cp` i `PV2 <= 0`, maty `PV1` wymuszony mat i `PV2 <= 0`, remis `|score| <= 50 cp` i `PV1 - PV2 >= 250 cp`, profilaktyka zależna od diagnozy.
- Maksymalna długość linii: **15 półruchów**; maksymalnie **4 linie** na zadanie (`main` + do 3 gałęzi); maksymalnie 2 alternatywne obrony na węzeł przeciwnika.
- Duplikaty linii: odrzucamy identyczne sekwencje ruchów; linie kończące się matem/patem/niewystarczającym materiałem deduplikujemy po pozycji końcowej, zachowując najdłuższą. Nie deduplikujemy tylko dlatego, że gałęzie mają ten sam pierwszy ruch.
- Wszystkie komentarze w kodzie po angielsku; dokumentacja planistyczna po polsku.
- Pliki robocze i cache wyłącznie w ignorowanym `build-data/expansion/`; nie commitujemy bazy tymczasowej ani pobranych PGN.
- Testy jednostkowe nie wymagają prawdziwego Stockfisha ani sieci (wstrzykiwany silnik/fetch); pełny skan uruchamiamy osobnym CLI.

## Rozważane podejścia

### A. Weryfikacja silnikiem wszystkich 6,2 mln wierszy

Odrzucone: silnik na wszystkich 5,4 mln pozycji w ratingu 800–2600 to wiele godzin/dni pracy mimo szybkości `depth 16`; brak możliwości pokrycia nocy.

### B. Kwoty na wszystkie motywy + dwustopniowy silnik + linie boczne (wybrane)

Pełny strumieniowy skan bazy zbiera kandydatów z każdego z 73 motywów (z priorytetem jakości i podziałem na przedziały ratingu, z obowiązkowym minimum dla rzadkich motywów). Tani filtr silnikowy wybiera obiecujące pozycje, twarda weryfikacja potwierdza pełną linię i profilaktykę, a dopiero potem generator dopisuje i weryfikuje linie boczne. Daje pokrycie wszystkich motywów i pozwala zmieścić się w jednej nocy dzięki 12 rdzeniom/24 wątkom.

### C. Losowa próbka bez kwot tematycznych

Odrzucone: nie gwarantuje pokrycia wszystkich motywów, a rzadkie motywy (`underPromotion`, `castling`, `vukovicMate`) niemal na pewno wypadłyby z próbki.

## Decyzje projektowe

- **Wybór kandydatów:** jeden przebieg po całej bazie; dla każdego motywu utrzymujemy kolejkę kandydatów uporządkowaną jakościowo (popularność, liczba zagrań, `RatingDeviation`, równomierność ratingu), z twardą minimalną reprezentacją rzadkich motywów. Brak sztywnego progu popularności, żeby nie zgubić rzadkich motywów (obecny zbiór też zawiera pozycje z popularnością 73). Dodatkowo osobna kwota na pool „generic-only”, żeby zadania bez taktycznego tagu też miały szansę wejść do zbioru.
- **Źródło tagów:** kolumna `Themes` z bazy Lichess jest źródłem prawdy i to ona zasila menu motywów Lichess. Lichess ma tam m.in. `promotion` (150 009 zadań), `underPromotion` (1 150), `castling` (2 528), `enPassant` (8 756), `doubleCheck` (32 549), `discoveredCheck` (108 796), `quietMove` (260 607), `sacrifice` (469 148), `fork` (798 143), `pin` (373 102), `skewer` (137 650), `backRankMate` (209 935). W ekspansji zachowujemy **wszystkie** oryginalne tagi Lichess (dotychczasowy zbiór część z nich obcinał, np. `I5OkL` w bazie ma `promotion`, a w aplikacji go nie ma).
- **Własne tagi (`derive-themes`):** dopiero gdy zadanie nie ma danego tagu w `Themes`, skrypt może dodać wyłącznie **pewniaki mechaniczne** wyliczone wprost z ruchu rozwiązującego: `promotion`, `underpromotion` (promocja inna niż hetman), `castling`, `en passant`, `double check`. Oryginalnych tagów nigdy nie nadpisujemy ani nie usuwamy; funkcja jest czysta i testowana na przygotowanych pozycjach.
- **Tagi odłożone na później:** `fork`, `pin`, `skewer`, `sacrifice`, `backRankMate` oraz `discoveredCheck` i `quietMove` wymagają semantyki, której prosta heurystyka nie odwzorowuje wiernie (audyt wykazał nadmiarowe otagowania względem oryginalnych tagów Lichess) — nie wchodzą do automatycznego tagowania w tej ekspansji. `derive-themes` jest etapem opcjonalnym i nie blokuje selekcji, weryfikacji ani scalenia zbioru.
- **Bilans pokrycia:** raport końcowy podaje osobno liczbę zadań z oryginalnym tagiem motywu (wszystkie 73 tagi) i liczbę z tagami wyliczonymi; próg jakości zadania nie zależy od źródła tagu.
- **Tryb silnika:** domyślny i wiążący jest `go depth 16` z `MultiPV = 2` (linie boczne: `depth 16`, `MultiPV = 3`). Na tej maszynie benchmark 406 pozycji dał średnio ~58 ms na analizę `depth 16` vs 3 s dla `movetime 3000` (~50× szybciej), więc noc wystarcza na wielokrotnie szerszą pulę kandydatów. Wersję Stockfisha i ustawienia (`Threads=1`, `Hash=128`, `MultiPV`) zapisujemy w raporcie, żeby wyniki były odtwarzalne. Opcjonalny audyt `movetime 3000` służy tylko do wyrywkowej kontroli przyjętych zadań.
- **Etapy z checkpointami:** `candidates.jsonl` → `quick-pass.jsonl` → `verified.jsonl` → `with-lines.jsonl` → `merged.json`; każdy etap można wznowić po przerwaniu i ponowić dla brakujących ID.
- **Dobór celu:** najpierw minimum 1 zadanie na każdy z 73 motywów (docelowo 3+ dla motywów z co najmniej 30 kandydatami), potem dobijanie do **3000** zadań łącznie (~2824 nowych), z twardym minimum **1000** i rozciągnięciem do **5000**, jeśli PGN i scalenie pójdą gładko; stały limit czasu `EXPANSION_DEADLINE` i adaptacyjne doładowywanie kolejnych porcji kandydatów.
- **Historia partii:** pobierana dopiero dla zadań przyjętych po weryfikacji (oszczędność limitów API), cache PGN w `build-data/expansion/games/`; jeśli PGN nie odtworzy `start.fen`, zadanie trafia do kwarantanny, a nie do zbioru.
- **Linie boczne:** generowane po twardej weryfikacji linii głównej; nieudana gałąź odrzuca tylko gałąź, nigdy całego zadania. Każda gałąź ma własną weryfikację unikalności ruchów rozwiązującego i warunków celu.
- **Scalanie:** istniejące 176 zadań zostaje na początku w dotychczasowej kolejności (numery i linki się nie zmieniają); nowe zadania są dopisywane na końcu, sortowane po `rating` i `id`. Testy zbioru przechodzą z dokładnych liczności na niezmienniki + minimalne progi pokrycia.

## Otwarte kwestie przekazane wykonawcy

- Dokładny próg „istotności błędu” dla diagnozy `balanced` i remisów: przyjąć spadek oceny strony popełniającej błąd o co najmniej 150 cp między pozycją przed błędem (najlepszy ruch) a pozycją po błędzie; zapisać w raporcie liczbę odrzuceń.
- Dopuszczenie remisów przez pat: produkt je obsługuje, więc nowa partia może je przyjąć, o ile spełniają progi remisowe i testy końcowe.
- Ewentualne odrzucenia istniejących 176 zadań przy audycie `depth 16` / opcjonalnym `movetime 3000`: nie usuwać automatycznie; zapisać listę w raporcie do decyzji człowieka.
