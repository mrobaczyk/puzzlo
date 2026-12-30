# Puzzlo — specyfikacja i plan wdrożenia

## 1. Cel i zakres MVP

**Puzzlo** to aplikacja webowa (*mobile-first*) do treningu kalkulacji szachowej. Docelowo będzie PWA hostowaną na **GitHub Pages**, a większe paczki danych będą publikowane w **GitHub Releases**.

* **Główny tryb:** `Extended` + pełne drzewko wariantów (nacisk na analitykę i szukanie „jedynego ruchu”, bez trybu *ChessTempo*).
* **Pierwszy etap/testy (stan obecny):** `176` zadań w lokalnym, wersjonowanym zbiorze (98 wygranych, 78 remisów). `56` zadań ma rozgałęzienia (27 wygranych i 29 remisowych), łącznie `242` linie drzewka (w tym 18 linii wygranych pozycyjnych/materialnych, 104 linie remisów pozycyjnych i 10 linii przez niewystarczający materiał). Wystarcza to do sprawdzenia przepływu aplikacji, filtrowania i zapisu postępu; pełna baza, shardy i GitHub Releases są nadal osobnym etapem.
* **Docelowe skalowanie:** po sprawdzeniu pionowego wycinka można przygotować większy zbiór (początkowy cel: ok. `10 000` zadań) z bazy Lichess (`lichess_db_puzzle.csv.zst`, CC0-1.0), podzielony na shardy. To osobny etap, nie warunek rozpoczęcia prac.
* **Świadomie pominięte w MVP:** logowanie, konta, backend, rankingi (gracza i zadań), komentarze, głosowanie na motywy, monetyzacja/płatności.
* **Pamięć lokalna:** `IndexedDB` (`puzzlo_db`, v1) za interfejsem `ProgressStore` + eksport/import JSON (`merge` / `replace`).
* **Licencja i branding:** planowana licencja kodu to **GPL-3.0**; przed publikacją należy dodać plik licencji i zweryfikować licencje zależności oraz zasobów. Projekt jest niezależny od Lichess; dane źródłowe zadań są na CC0-1.0, a użyte zestawy SVG wymagają atrybucji zgodnej z ich licencją.

---

## 2. Reguły szachowe i twarde progi silnika

Oceny są w centypionach i znormalizowane do perspektywy strony, która ma wykonać oceniany ruch; `PV1` i `PV2` oznaczają oceny najlepszego i drugiego najlepszego ruchu. Maty wymuszone klasyfikuje się osobno, z zachowaniem perspektywy strony.

Zadanie kwalifikuje się tylko wtedy, gdy przed błędem pozycja jest wyrównana albo przewagę ma strona, która popełnia błąd. Odrzucamy zadania, w których już przed błędem istotną przewagę ma rozwiązujący — nawet jeśli błąd prowadzi do wymuszonego mata. Ocena kandydata i ruchu profilaktycznego musi być zgodna z przyjętym progiem diagnozy `±1.5` piona; wynik bliski progu lub niepewny należy sprawdzić głębiej.

* **Wygrana pozycyjna lub materialna (`goal: "win"`):** na każdym ruchu rozwiązującego ruch z linii musi być `PV1 >= +3.0`, a `PV2 <= 0.0`; zasada jednego dobrego ruchu obowiązuje też na kolejnych ruchach w gałęzi.
* **Wykorzystanie błędu prowadzącego do mata (`goal: "win"`):** `PV1` musi być wymuszonym matem dla rozwiązującego, a `PV2 <= 0.0` również w matach — drugi ruch nie może być wygrywający ani matujący.
* **Ratunek remisu (`goal: "draw"`):** po błędzie i na końcu linii ocena z perspektywy rozwiązującego musi mieścić się w granicach `±0.50` piona, a każdy ruch rozwiązującego musi być `PV1` z zapasem `PV1 - PV2 >= 2.50` piona. Dopuszczalne są też wymuszone remisy przez niewystarczający materiał (obecnie 5 zadań; zadań kończących się patem obecnie nie ma w zbiorze).
* **Ruch profilaktyczny:** wybrany ruch musi być `PV1` w pozycji przed błędem i spełniać próg diagnozy `±1.5` piona. Drugi ruch musi być jednoznacznie zły: dla diagnozy `balanced` `PV1 - PV2 >= 2.5` piona, a dla przewagi strony popełniającej błąd `PV2 <= 0.0`. Jeśli najlepszy ruch przed błędem już faworyzuje rozwiązującego, zadanie odpada.
* Błąd powinien istotnie pogarszać pozycję strony, która go popełniła. Ruch profilaktyczny musi być jedynym ruchem utrzymującym wymagany wynik; ocena w granicach progu jest heurystyką, a nie dowodem teoretycznego remisu.
* **Jeden poprawny ruch w modelu:** model sesji i drzewka obsługuje jeden poprawny ruch na węźle. Zadania z alternatywnymi wygrywającymi, remisowymi lub matującymi ruchami są odrzucane podczas kuracji (`PV2 > 0` lub brak wymaganego zapasu), a nie prezentowane jako w pełni obsłużone. Obsługa wielu akceptowanych ruchów w jednym węźle pozostaje poza zakresem.
* **Weryfikacja:** filtr szybki używa głębokości 12–14, a weryfikacja twarda — głębokości 16 z `MultiPV = 2` (do oceny jedyności wystarczą `PV1`/`PV2`); cały zbiór 176 zadań został sprawdzony na każdym ruchu rozwiązującego i profilaktycznym. Przy skalowaniu można podnieść weryfikację do głębokości 18+.
* Progi są heurystyką selekcji, nie dowodem teoretycznej poprawności. Niepewne wyniki silnika należy odrzucić lub zweryfikować głębiej, zamiast automatycznie uznawać je za rozwiązanie.

### Limity i reguły przycinania drzewka wariantów

* Maksymalna głębokość gałęzi: `<= 15` półruchów (preferowane `12–15`).
* Maksymalna liczba odpowiedzi obronnych przeciwnika na węzeł: `2–3` (sortowane od najtwardszej obrony wg silnika, bez śmieciowych gałęzi).
* Ograniczenia drzewka dotyczą prezentowanych wariantów, nie zwalniają z weryfikacji innych legalnych obron przy ocenie, czy mat jest wymuszony. Nie należy nazywać ograniczonego drzewka pełnym; gałąź ucięta przed matem wymaga wskazania ograniczenia, a nie udawania zakończonej sekwencji matowej.
* **Warunek rozwijania węzła gracza:** reguła jednego dobrego ruchu (`PV1` z linii, `PV2 <= 0.0`) obowiązuje wszystkie kategorie, w tym maty. Nie rozwijamy węzłów z alternatywnymi wygrywającymi, remisowymi lub matującymi ruchami — takie zadania są odrzucane na etapie weryfikacji.
* **Gałęzie z tym samym ruchem:** nie odrzucamy odpowiedzi przeciwnika tylko dlatego, że wymuszają ten sam pierwszy ruch gracza. Różne odpowiedzi mogą prowadzić do innych pozycji i dalszych wariantów, więc ich pominięcie zaniżałoby drzewko. Deduplikować wolno wyłącznie równoważne pozycje/warianty według jawnie zdefiniowanego klucza, nigdy na podstawie samego `moveUci`; wyjątkiem jest deduplikacja linii o tym samym ruchu końcowym (dla matów oraz remisów), gdzie zachowujemy najdłuższą linię dla danego klucza ruchu końcowego.
* **Faza 4 (profilaktyka):** osobna weryfikacja ruchu obronnego strony popełniającej błąd przed błędem (`bestMoveUci`, `secondBestEvalCp`), w tym jedyności ruchu według progów z sekcji wyżej.

### Klasyfikacja typu ruchu (`moveKind`)

Wyliczana statycznie w `precompute_shards.py` na obiekcie `chess.Board` przed `board.push(move)` (nie zgadujemy typu ze stringa SAN):

* `capture_check` — bicie (w tym *en passant*) dające szach.
* `capture` — bicie bez szacha.
* `check` — szach bez bicia.
* `quiet` — ruch, który nie jest biciem i nie daje szacha (opcjonalnie można wydzielić `promotion` dla promocji bez bicia i szacha).

---

## 3. Przepływ 4 faz trybu `Extended`

1. **Diagnoza (`diagnosis`):** gracz ocenia pozycję przed błędem: remis, przewaga białych lub przewaga czarnych. W kwalifikujących się zadaniach przewaga nie należy do rozwiązującego. Gdy start jest przegrywający dla rozwiązującego, po błędzie przeciwnika pojawia się drugi podkrok oceny (czy teraz wygrywa, czy remisuje); dla startu równego wystarcza Assess i blunder.
2. **Blunder (`blunder`):** animacja błędu z partii (`start.blunderUci`).
3. **Kara + drzewko (`tree`):** gracz wykonuje ruchy i zamyka wszystkie istotne gałęzie drzewka wariantów.
4. **Profilaktyka (`prophylaxis`):** cofnięcie do pozycji sprzed błędu — gracz wskazuje lepszy ruch obronny utrzymujący co najmniej równowagę albo przewagę strony broniącej się.

### System podpowiedzi (losowanie bez powtórek)

* **Faza 3 (atak/drzewko):** pula z `hints` (typy: `themes`, `moveKind`, `piece`, `goal`; podpowiedź o kształcie drzewa `treeShape` została usunięta):
  * `themes` — motywy z CSV Lichess,
  * `moveKind` — charakter szukanego ruchu (`capture` / `check` / `capture_check` / `quiet`),
  * `pieceType` — typ i kolor bierki bez pola; pojawia się tylko wtedy, gdy na planszy są co najmniej 2 bierki tego samego koloru i typu, i zawsze przed `piece`,
  * `piece` — podświetlenie pola startowego bierki z UCI,
  * `goal` - `win` / `draw`; obecnie wyłączany dynamicznie wszędzie, bo polecenie w fazie Solve po ocenie pozycji podaje wynik, a w Prevent cel jest już w treści.
* **Faza 4 (obrona):** pula z `prophylaxisHints` (`piece`, `moveKind`; `goal` jest wyłączany dynamicznie, bo polecenie w tej fazie już podaje cel).
* Nigdy nie zwracaj pustej podpowiedzi; każde kolejne kliknięcie losuje z niewykorzystanej reszty. Stan wykorzystania jest zapisywany w `SessionState` (`hintsUsed`, `positionHintsUsed`, `prophylaxisHintsUsed`, `hintVersion: 5`).

---

## 4. Architektura i stack techniczny

* **Frontend:** Vite + TypeScript; workflow GitHub Pages publikuje build dla `/puzzlo/`. PWA (`manifest.webmanifest` + Service Worker) pozostaje do dodania.
* **Szachownica:** `@lichess-org/chessground` 10.5.0 z assetami i glifami Lichess (GPL-3.0): współrzędne, podświetlenia, strzałki/kółka, glify SVG.
* **Logika szachowa:** `chessops` 0.15.2 (GPL-3.0) — walidacja ruchów, FEN, SAN/UCI, detekcja mata/patu/niewystarczającego materiału.
* **Grafiki bierek:** SVG z ekosystemu Lichess (z zachowaniem atrybucji właściwej dla zestawu).
* **Silnik w przeglądarce (zaimplementowany):** portable `stockfish.js` 10.0.2 WASM w Web Workerze, kompatybilny z GitHub Pages bez COOP/COEP, `MultiPV = 3`: start od `depth 16`, ciągłe pogłębianie `go infinite` przyciskiem `+` do zatrzymania `Stop`, ocena, 3 linie PV, eval gauge i strzałki Lichess.
* **Pipeline precompute (planowany):** Python 3.10+ (`python-chess`, `zstandard`) + lokalny Stockfish UCI (`MultiPV`) + walidator `validate_manifest.py`. Obecnie dostępny jest jedynie skrypt `scripts/evaluate-puzzles.ts` do lokalnej oceny zbioru.

---

## 5. Kontrakty danych

### 5.1. Rekord zadania (JSON; na początku lokalny plik testowy, docelowo shardy)

Aktualny kontrakt (`src/domain/puzzle.ts`):

Kontrakt pozycji: `start.fen` to pozycja **przed** błędem, a `start.blunderUci` jest ruchem strony na posunięciu. Po tym ruchu na posunięciu jest strona rozwiązująca zadanie; od jej perspektywy określone jest `goal`. Drzewko kary zaczyna się po wykonaniu błędu. Ruch profilaktyczny jest wskazywany przez `prophylaxisUci` w pozycji `start.fen`.

```json
{
  "id": "string",
  "rating": 1840,
  "themes": ["fork"],
  "source": "lichess-game",
  "sourceGameUrl": "https://lichess.org/game/...",
  "goal": "win",
  "diagnosis": "balanced",
  "start": {
    "fen": "string",
    "blunderUci": "string",
    "historyUci": ["e2e4", "e7e5"]
  },
  "tree": {
    "lines": [
      { "id": "main", "moves": ["e2e4", "e7e5"] }
    ]
  },
  "prophylaxisUci": "string",
  "hints": ["themes", "moveKind", "piece", "goal"],
  "prophylaxisHints": ["piece", "goal", "moveKind"]
}
```

Pola `sourceGameUrl` i `start.historyUci` są opcjonalne. Obecny rekord nie zawiera pól `defensePhase` ani `eval*` — weryfikacja silnika odbywa się offline, a typ ruchu do podpowiedzi jest wyliczany w runtime (`src/session/hints.ts`). Docelowy kontrakt shardów z manifestem (§5.2) pozostaje do wdrożenia w etapie skalowania.

### 5.2. `manifest.json` (dopiero po przejściu z małego zbioru na shardy)

* `schemaVersion`: `1`
* `datasetId`: `"puzzlo-extended-tree"`
* `generatedAt`, `license`, `totalPuzzles`
* `shardDefaults`: `{ encoding: "json", compression: "none", basePath: "./shards/" }`
* `goals`: `["win", "draw"]`
* `themes`: posortowana tablica unikalnych motywów, `themeIndex`: mapa `theme -> int`
* `shards[]`: `id`, `file`, `url` (opcjonalnie dla GitHub Releases), `sha256`, `byteSize`, `count`, `ratingMin`, `ratingMax`, `goalCounts`, `themeCounts`, `puzzleIds`

### 5.3. `IndexedDB` (`puzzlo_db`, v1) + `ProgressStore`

Obecnie `IndexedDbProgressStore` (`src/storage/progress-store.ts`) obsługuje tabele `puzzle_progress` i `attempts` oraz metody `getProgress`, `getProgressMap`, `upsertProgress`, `listCompletedIds`, `recordAttempt`, `listRecentAttempts`.

Docelowy zakres (do uzupełnienia):

* `puzzle_progress` (`keyPath: "puzzleId"`, indeksy: `by_status`, `by_updated_at`, `by_rating`)
* `attempts` (`keyPath: "attemptId"`, indeksy: `by_puzzle_id`, `by_timestamp`)
* `filter_presets` (`keyPath: "id"`, indeksy: `by_updated_at`)
* `meta` (`keyPath: "key"`)
* Metody `ProgressStore`: `getProgress`, `getProgressMap`, `upsertProgress`, `listCompletedIds`, `recordAttempt`, `listAttempts`, `listRecentAttempts`, `listPresets`, `savePreset`, `deletePreset`, `getActivePresetId`, `setActivePresetId`, `exportSnapshot`, `importSnapshot`, `clearAll`.

---

## 6. Filtrowanie i losowanie po stronie klienta

Stan obecny: `filterPuzzles` oraz `chooseRandomPuzzle` (`src/data/filter-puzzles.ts`) są zaimplementowane i testowane; pełny interfejs filtrów, presety oraz shardy z manifestem pozostają do podłączenia.

1. **Etap testowy:** wczytanie małego lokalnego zbioru zadań; bez manifestu, shardów i pobierania z Releases.
2. **Etap skalowania:** zawężenie listy shardów z `manifest.json` po `ratingMin`/`ratingMax` oraz `goalCounts`.
3. Dla `themes`: `OR` zawęża po `themeCounts`, `AND` traktuje shardy z niezerowymi licznikami jako kandydatów do dokładnego sprawdzenia po pobraniu.
4. Cache pobranego shardu w pamięci / Cache API; odfiltrowanie rekordów po pełnych kryteriach oraz wykluczenie ID z `listCompletedIds()` (gdy aktywne `excludeCompleted`).
5. Losowanie zadania i inicjalizacja fazy 1. Gdy filtry nie zwrócą żadnego zadania, UI pokazuje jasny komunikat i pozwala zmienić filtry.

---

## 7. Szczegółowy plan realizacji dla agenta (kolejność kroków)

### Krok 1: Mały zestaw testowy i pionowy wycinek

* **Zrealizowane:** lokalny zbiór 176 zadań (98 wygranych, 78 remisów) z historiami partii, drzewkami wariantów (56 zadań z rozgałęzieniami, 242 linie) i zweryfikowanymi ruchami; przepływ diagnoza → blunder → drzewko → profilaktyka oraz testy reguł i przejść faz.
* **Zrealizowane:** walidacja legalności, Stockfish depth 16 na każdym ruchu rozwiązującego i profilaktycznym, progi jednego dobrego ruchu także dla matów; zadania z alternatywnymi dobrymi ruchami są odrzucane.
* **Stan:** dane ładowane są lokalnie; nie ma jeszcze generatora shardów, GitHub Releases ani pełnej bazy.

### Krok 2: Warstwa danych i postęp lokalny

* **Zrealizowane częściowo:** nazewnictwo `puzzlo_db`/`puzzlo-extended-tree`, `filterPuzzles` (`ratingMin/Max`, `goal`, `themes` AND/OR, `excludeCompleted`) i podstawowy `IndexedDbProgressStore` (`puzzle_progress`, `attempts`).
* **Do uzupełnienia:** podłączenie filtrów do UI, presety, eksport/import JSON (`merge` / `replace`), cache manifestu i shardów.

### Krok 3: Szachownica i silnik w przeglądarce

* **Zrealizowane:** plansza i logika znajdują się w `src/main.ts`, `src/chess/position.ts` (`makeFen`, `applyUci`, `replayMoves`) oraz `src/chess/board-glyph.ts`; działają `@lichess-org/chessground`, koordynaty, podświetlenia, strzałki/kółka i glify Lichess.
* **Zrealizowane:** silnik WASM (`src/engine/stockfish-wasm.ts`) uruchamiany jest na żądanie w analizie po ukończeniu/oddaniu zadania: 3 linie PV, eval gauge, strzałki Lichess, `+` (`go infinite`) i Stop; pipeline generowania zadań pozostaje poza aplikacją.

### Krok 4: Integracja `session-machine` z UI i hintami

* **Zrealizowane:** `HintType` obejmuje `goal`, `themes`, `moveKind`, `piece` (podpowiedź `treeShape` usunięta); logika w `src/session/hints.ts`, stan sesji w `src/session/session-machine.ts`, `hintVersion: 5`.
* **Zrealizowane:** losowanie podpowiedzi bez powtórek, zapis `PuzzleProgress` w `IndexedDbProgressStore`, widok drzewka wariantów i historia ruchów.
* **Decyzja:** model pozostaje przy jednym poprawnym ruchu na węźle; zadania z alternatywnymi wygrywającymi/remisowymi/matującymi ruchami są odrzucane w kuracji, zamiast być przedstawiane jako obsługiwane.

### Krok 5: Pipeline, skalowanie i publikacja

* Dodać `precompute_shards.py`, walidator manifestu oraz testy (w tym `classify_move_kind` i przycinanie drzewka); reguły przycinania nie mogą usuwać odrębnych gałęzi tylko ze względu na identyczny pierwszy ruch.
* Wygenerować i zweryfikować niewielką próbkę przed przetworzeniem większego zbioru. Następnie zwiększać liczbę zadań etapami, aż do docelowych ok. `10 000`.
* Dopiero przy większym zbiorze dodać manifest, shardy i publikowanie w Releases; workflow GitHub Pages już istnieje. Przed publicznym wdrożeniem dodać PWA (manifest, ikony, Service Worker) i potwierdzić licencje.

---

## 8. Kryteria akceptacji (Definition of Done)

### Kryteria pierwszego etapu

* Lokalny zbiór zadań (obecnie 176) ładuje się bez shardów, a filtry i losowanie działają na małym zbiorze.
* Można przejść wszystkie 4 fazy przynajmniej dla reprezentatywnych zadań, a postęp pozostaje po przeładowaniu strony.
* Testy sprawdzają legalność ruchów, przejścia faz i zapis/odczyt postępu; testy jednostkowe nie wymagają uruchamiania Stockfish WASM ani pipeline'u pełnej bazy.

### Kryteria etapu skalowania

* `validate_manifest.py --strict-warnings` przechodzi z kodem `0` (brak błędów `sha256`, `byteSize`, `count`, `goalCounts`, zakresów ratingu i duplikatów ID).
* Dla wszystkich kategorii, w tym matów, każdy ruch rozwiązującego spełnia zasadę jednego dobrego ruchu (`PV1` z linii, `PV2 <= 0.0`); zadania matowe z alternatywnymi ruchami matującymi są odrzucane. Odrębnych gałęzi nie odrzuca się tylko ze względu na ten sam `moveUci`.
* Zbiór nie zawiera zadań, w których rozwiązujący miał istotną przewagę przed błędem. Ruch profilaktyczny jest jedynym ruchem utrzymującym wymagany wynik według przyjętej heurystyki, także w zadaniach kończących się matem.
* Typ ruchu (`moveKind`) do podpowiedzi jest wyliczany poprawnie dla każdego ruchu rozwiązania i fazy profilaktyki.
* Filtrowanie `rating` + `goal` + `themes` (`AND`/`OR`) nie zawiesza UI i nie pobiera shardów poza zakresem.
* Silnik WASM analizuje pozycję na żądanie na urządzeniu mobilnym bez błędów COOP/COEP.
* Eksport i ponowny import snapshotu JSON (`merge`) zachowuje postępy i presety.

---

## 9. Stan wdrożenia (2026-12-28)

Zrealizowano:
* Zbiór **176 zadań**: 98 wygranych (85 matowych + 13 pozycyjnych/materialnych na głównej linii) i 78 remisów (73 pozycyjne + 5 przez niewystarczający materiał na głównej linii). `56` zadań ma rozgałęzienia (27 wygranych i 29 remisowych; dodatkowe zweryfikowane obrony przeciwnika), łącznie 242 linie (18 linii wygranych pozycyjnych/materialnych, 104 linie remisów pozycyjnych, 10 przez niewystarczający materiał, reszta maty). Wszystkie ruchy rozwiązującego i profilaktyczne zweryfikowane Stockfishem depth 16 z `MultiPV = 2`; w pozycjach `balanced` drugi ruch profilaktyczny jest co najmniej 2.5 piona gorszy (`PV1 - PV2 >= 2.5`), a przy przewadze `PV2 <= 0.0`; zadania z drugim dobrym ruchem rozwiązującego są odrzucone. `hintVersion: 5`.
* Plansza na `@lichess-org/chessground` 10.5.0 z glifami SVG Lichess: `??`, `✓`, `✗`, `#` mata, niebieska kłódka pata (glif pata lokowany na polu króla w patie). Współrzędne w planszy, last-move/check/legal-dest, strzałki/kółka, stosowanie glifów jak na Lichessie.
* Pełny przepływ 3 faz (`Assess` → `Solve` → `Save draw` / `Keep advantage`, z etykietą `Prevent` przed wynikiem oceny), statyczne paski postępu, historia partii i drzewko wariantów, otwieranie zadania przez `?puzzle=<id>` lub `?puzzle=<number>`, linki Lichess do `https://lichess.org/training/<id>` (dla zadań ręcznych do analizy pozycji).
* Analiza po ukończeniu/oddaniu zadania: Stockfish WASM (`stockfish.js` 10.0.2, GPL-3.0) z 3 liniami PV, eval gauge przy planszy, strzałkami Lichess, nawigacją po historii (w tym ruchach z zadania), `+` uruchamiającym `go infinite` do zatrzymania `Stop`, przyciskami pokazywanymi naprzemiennie i etykietą `depth`.
* Podpowiedzi: `themes`, `moveKind`, `pieceType`, `piece` (`goal` wyłączany dynamicznie, `treeShape` usunięta), bez powtórek; sesje i postęp w IndexedDB; workflow GitHub Pages.

Pozostało do wdrożenia:
1. Pełny interfejs filtrów (`filterPuzzles`: rating, goal, motywy AND/OR, `excludeCompleted`), presety oraz eksport/import JSON (`merge` / `replace`) z `ProgressStore`.
2. Pipeline danych: `precompute_shards.py`, `validate_manifest.py`, manifest i shardy; docelowe skalowanie do ok. 10 000 zadań.
3. PWA (`manifest.webmanifest`, ikony, Service Worker), pełne pliki licencji i atrybucji, ewentualne podniesienie weryfikacji silnika do depth 18+ przy większym zbiorze.
4. Ewentualne zadania kończące się patem (obecnie 0 po zaostrzeniu kuracji) — wymagają osobnego, bezpiecznego źródła/kuracji.
