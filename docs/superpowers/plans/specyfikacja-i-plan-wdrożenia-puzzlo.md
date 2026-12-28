# Puzzlo — specyfikacja i plan wdrożenia

## 1. Cel i zakres MVP

**Puzzlo** to aplikacja webowa (*mobile-first*) do treningu kalkulacji szachowej. Docelowo będzie PWA hostowaną na **GitHub Pages**, a większe paczki danych będą publikowane w **GitHub Releases**.

* **Główny tryb:** `Extended` + pełne drzewko wariantów (nacisk na analitykę i szukanie „jedynego ruchu”, bez trybu *ChessTempo*).
* **Pierwszy etap/testy:** `5–10` zadań w małym, wersjonowanym zbiorze testowym. Wystarczy to do sprawdzenia przepływu aplikacji, filtrowania i zapisu postępu; na tym etapie nie potrzeba pełnej bazy, shardów ani GitHub Releases.
* **Docelowe skalowanie:** po sprawdzeniu pionowego wycinka można przygotować większy zbiór (początkowy cel: ok. `10 000` zadań) z bazy Lichess (`lichess_db_puzzle.csv.zst`, CC0-1.0), podzielony na shardy. To osobny etap, nie warunek rozpoczęcia prac.
* **Świadomie pominięte w MVP:** logowanie, konta, backend, rankingi (gracza i zadań), komentarze, głosowanie na motywy, monetyzacja/płatności.
* **Pamięć lokalna:** `IndexedDB` (`puzzlo_db`, v1) za interfejsem `ProgressStore` + eksport/import JSON (`merge` / `replace`).
* **Licencja i branding:** planowana licencja kodu to **GPL-3.0**; przed publikacją należy dodać plik licencji i zweryfikować licencje zależności oraz zasobów. Projekt jest niezależny od Lichess; dane źródłowe zadań są na CC0-1.0, a użyte zestawy SVG wymagają atrybucji zgodnej z ich licencją.

---

## 2. Reguły szachowe i twarde progi silnika

Oceny są w centypionach i znormalizowane do perspektywy strony, która ma wykonać oceniany ruch; `PV1` i `PV2` oznaczają oceny najlepszego i drugiego najlepszego ruchu. Maty wymuszone klasyfikuje się osobno, z zachowaniem perspektywy strony.

Zadanie kwalifikuje się tylko wtedy, gdy przed błędem pozycja jest wyrównana albo przewagę ma strona, która popełnia błąd. Odrzucamy zadania, w których już przed błędem istotną przewagę ma rozwiązujący — nawet jeśli błąd prowadzi do wymuszonego mata. Ocena kandydata i ruchu profilaktycznego musi być zgodna z przyjętym progiem diagnozy `±1.5` piona; wynik bliski progu lub niepewny należy sprawdzić głębiej.

* **Wygrana pozycyjna lub materialna (`goal: "win"`):** `PV1 >= +3.0` **oraz** `PV2 <= 0.0`; zasada jednego dobrego ruchu dotyczy tej kategorii.
* **Ratunek remisu (`goal: "draw"`):** `PV1 >= -0.1` (lub wymuszony remis/korzystniejszy wynik) **oraz** `PV2 <= -3.0`.
* **Wykorzystanie błędu prowadzącego do mata (`goal: "win"`):** po błędzie silnik wskazuje wymuszony mat dla rozwiązującego, a pozycja przed błędem spełnia powyższy warunek. Nie wymagamy `PV2 <= 0.0`: także drugi ruch może wygrywać, a nawet prowadzić do mata.
* Błąd powinien istotnie pogarszać pozycję strony, która go popełniła. Ruch profilaktyczny musi być od niego lepszy i według oceny silnika zachować co najmniej równowagę z perspektywy broniącego się, zgodnie z progiem diagnozy. Samo uniknięcie szybkiego mata przy zachowaniu istotnej przewagi rozwiązującego nie wystarcza. Ocena w granicach progu jest heurystyką, a nie dowodem teoretycznego remisu.
* W zadaniach matowych należy uwzględnić alternatywne ruchy prowadzące do mata, zamiast uznawać je automatycznie za błędne. Generator i model sesji wymagają rozbudowy do akceptowania wielu poprawnych ruchów w tej samej pozycji; obecny prototyp sprawdza jedną wskazaną kontynuację aktywnej linii i nie realizuje jeszcze tego wymagania. Weryfikacja obejmuje legalne odpowiedzi obronne i dostępne ruchy rozwiązującego, z podaniem głębokości i ograniczeń analizy; sama główna linia silnika nie dowodzi kompletności.
* **Weryfikacja dwuetapowa w precompute:**
  1. Szybki filtr (np. głębokość 12–14, lekki bufor `±0.3` / `±0.5` cp-equivalent).
  2. Weryfikacja twarda (głębokość 18+, `MultiPV >= 2`) na progach właściwych dla danej kategorii; maty ocenia się osobno od progów centypionowych.
* Progi są heurystyką selekcji, nie dowodem teoretycznej poprawności. Niepewne wyniki silnika należy odrzucić lub zweryfikować głębiej, zamiast automatycznie uznawać je za rozwiązanie.

### Limity i reguły przycinania drzewka wariantów

* Maksymalna głębokość gałęzi: `<= 15` półruchów (preferowane `12–15`).
* Maksymalna liczba odpowiedzi obronnych przeciwnika na węzeł: `2–3` (sortowane od najtwardszej obrony wg silnika, bez śmieciowych gałęzi).
* Ograniczenia drzewka dotyczą prezentowanych wariantów, nie zwalniają z weryfikacji innych legalnych obron przy ocenie, czy mat jest wymuszony. Nie należy nazywać ograniczonego drzewka pełnym; gałąź ucięta przed matem wymaga wskazania ograniczenia, a nie udawania zakończonej sekwencji matowej.
* **Warunek rozwijania węzła gracza:** dla kategorii z zasadą jednego dobrego ruchu rozwijamy wyłącznie węzły spełniające progi `PV1/PV2`. W zadaniach matowych nie stosujemy tego ograniczenia: należy reprezentować i akceptować zweryfikowane alternatywne ruchy matujące. Dopóki prototyp nie obsługuje alternatyw w jednym węźle, nie przedstawiamy jego listy wariantów jako kompletnej ani nie twierdzimy, że odrzucane legalne wygrane ruchy są obiektywnie błędne.
* **Gałęzie z tym samym ruchem:** nie odrzucamy odpowiedzi przeciwnika tylko dlatego, że wymuszają ten sam pierwszy ruch gracza. Różne odpowiedzi mogą prowadzić do innych pozycji i dalszych wariantów, więc ich pominięcie zaniżałoby drzewko. Deduplikować wolno wyłącznie równoważne pozycje/warianty według jawnie zdefiniowanego klucza, nigdy na podstawie samego `moveUci`.
* **Faza 4 (profilaktyka):** osobna weryfikacja ruchu obronnego przeciwnika przed błędem (`bestMoveUci`, `secondBestEvalCp`), w tym zachowania co najmniej równowagi.

### Klasyfikacja typu ruchu (`moveKind`)

Wyliczana statycznie w `precompute_shards.py` na obiekcie `chess.Board` przed `board.push(move)` (nie zgadujemy typu ze stringa SAN):

* `capture_check` — bicie (w tym *en passant*) dające szach.
* `capture` — bicie bez szacha.
* `check` — szach bez bicia.
* `quiet` — ruch, który nie jest biciem i nie daje szacha (opcjonalnie można wydzielić `promotion` dla promocji bez bicia i szacha).

---

## 3. Przepływ 4 faz trybu `Extended`

1. **Diagnoza (`diagnosis`):** gracz ocenia pozycję przed błędem: remis, przewaga białych lub przewaga czarnych. W kwalifikujących się zadaniach przewaga nie należy do rozwiązującego.
2. **Blunder (`blunder`):** animacja błędu z partii (`start.blunderUci`).
3. **Kara + drzewko (`tree`):** gracz wykonuje ruchy i zamyka wszystkie istotne gałęzie drzewka wariantów.
4. **Profilaktyka (`prophylaxis`):** cofnięcie do pozycji sprzed błędu — gracz wskazuje lepszy ruch obronny utrzymujący co najmniej równowagę albo przewagę strony broniącej się.

### System podpowiedzi (losowanie bez powtórek)

* **Faza 3 (atak/drzewko):** pula z `hints.enabledTypes`:
  * `themes` — motywy z CSV Lichess,
  * `treeShape` — głębokość, liczba gałęzi i liści (tylko gdy `branchCount > 1`),
  * `moveKind` — charakter szukanego ruchu (`capture` / `check` / `capture_check` / `quiet`),
  * `piece` — podświetlenie pola startowego bierki z UCI,
  * `goal` — `win` / `draw`.
* **Faza 4 (obrona):** pula z `hints.phase4EnabledTypes` (`piece`, `goal`, opcjonalnie `moveKind`).
* Nigdy nie zwracaj pustej podpowiedzi; każde kolejne kliknięcie losuje z niewykorzystanej reszty.

---

## 4. Architektura i stack techniczny

* **Frontend:** Vite + TypeScript + PWA (`manifest.webmanifest` + Service Worker z wersjonowaniem cache).
* **Szachownica:** `chessground` (GPL-3.0).
* **Logika szachowa:** `chessops` (GPL-3.0) — walidacja ruchów, odtwarzanie FEN w locie, SAN/UCI.
* **Grafiki bierek:** SVG z ekosystemu Lichess (z zachowaniem atrybucji właściwej dla zestawu).
* **Silnik w przeglądarce:** **jednowątkowy Stockfish WASM** w Web Workerze (kompatybilny z GitHub Pages bez nagłówków COOP/COEP), uruchamiany na żądanie użytkownika.
* **Pipeline precompute:** Python 3.10+ (`python-chess`, `zstandard`) + lokalny Stockfish UCI (`MultiPV`) + walidator `validate_manifest.py`.

---

## 5. Kontrakty danych

### 5.1. Rekord zadania (JSON; na początku lokalny plik testowy, docelowo shardy)

Kontrakt pozycji: `start.fen` to pozycja **przed** błędem, a `start.blunderUci` jest ruchem strony na posunięciu. Po tym ruchu na posunięciu jest strona rozwiązująca zadanie; od jej perspektywy określone jest `goal`. `defensePhase.fen` wskazuje pozycję przed błędem, w której strona popełniająca błąd ma znaleźć ruch profilaktyczny. Drzewko kary zaczyna się po wykonaniu błędu. `evalBeforeCp` i `evalAfterBlunderCp` są ocenami odpowiednich pozycji z perspektywy strony na posunięciu w każdej z nich. `bestEvalCp` i `secondBestEvalCp` są ocenami kandydatów na ruch z perspektywy strony wybierającej ruch. Generator musi stosować te konwencje konsekwentnie.

W docelowym kontrakcie należy osobno reprezentować wyniki matowe wraz z liczbą ruchów i stroną matującą, zamiast kodować mata jako zwykłą wartość centypionową. Drzewko musi obsługiwać wiele akceptowanych ruchów w jednym węźle. Poniższy przykład pokazuje tylko dotychczasowy wariant kontraktu i wymaga dostosowania przed wdrożeniem tych rozszerzeń.

```json
{
  "id": "string",
  "source": "lichess_puzzle_db",
  "rating": 1840,
  "themes": ["fork"],
  "goal": "win",
  "start": {
    "fen": "string",
    "turn": "w",
    "blunderUci": "string",
    "blunderSan": "string",
    "evalBeforeCp": 0,
    "evalAfterBlunderCp": 0
  },
  "defensePhase": {
    "fen": "string",
    "expectedGoal": "draw",
    "bestMoveUci": "string",
    "bestMoveSan": "string",
    "moveKind": "quiet",
    "bestEvalCp": 0,
    "secondBestEvalCp": 0,
    "hintAllowedTypes": ["piece", "goal", "moveKind"]
  },
  "tree": {
    "maxPly": 5,
    "nodeCount": 4,
    "branchCount": 1,
    "leafCount": 2,
    "root": {
      "moveUci": "string",
      "moveSan": "string",
      "moveKind": "capture_check",
      "evalCp": 0,
      "isSolution": true,
      "replies": []
    }
  },
  "hints": {
    "enabledTypes": ["themes", "treeShape", "moveKind", "piece", "goal"],
    "phase4EnabledTypes": ["piece", "goal", "moveKind"]
  }
}
```

### 5.2. `manifest.json` (dopiero po przejściu z małego zbioru na shardy)

* `schemaVersion`: `1`
* `datasetId`: `"puzzlo-extended-tree"`
* `generatedAt`, `license`, `totalPuzzles`
* `shardDefaults`: `{ encoding: "json", compression: "none", basePath: "./shards/" }`
* `goals`: `["win", "draw"]`
* `themes`: posortowana tablica unikalnych motywów, `themeIndex`: mapa `theme -> int`
* `shards[]`: `id`, `file`, `url` (opcjonalnie dla GitHub Releases), `sha256`, `byteSize`, `count`, `ratingMin`, `ratingMax`, `goalCounts`, `themeCounts`, `puzzleIds`

### 5.3. `IndexedDB` (`puzzlo_db`, v1) + `ProgressStore`

* `puzzle_progress` (`keyPath: "puzzleId"`, indeksy: `by_status`, `by_updated_at`, `by_rating`)
* `attempts` (`keyPath: "attemptId"`, indeksy: `by_puzzle_id`, `by_timestamp`)
* `filter_presets` (`keyPath: "id"`, indeksy: `by_updated_at`)
* `meta` (`keyPath: "key"`)
* Metody `ProgressStore`: `getProgress`, `getProgressMap`, `upsertProgress`, `listCompletedIds`, `recordAttempt`, `listAttempts`, `listRecentAttempts`, `listPresets`, `savePreset`, `deletePreset`, `getActivePresetId`, `setActivePresetId`, `exportSnapshot`, `importSnapshot`, `clearAll`.

---

## 6. Filtrowanie i losowanie po stronie klienta

1. **Etap testowy:** wczytanie małego lokalnego zbioru zadań; bez manifestu, shardów i pobierania z Releases.
2. **Etap skalowania:** zawężenie listy shardów z `manifest.json` po `ratingMin`/`ratingMax` oraz `goalCounts`.
3. Dla `themes`: `OR` zawęża po `themeCounts`, `AND` traktuje shardy z niezerowymi licznikami jako kandydatów do dokładnego sprawdzenia po pobraniu.
4. Cache pobranego shardu w pamięci / Cache API; odfiltrowanie rekordów po pełnych kryteriach oraz wykluczenie ID z `listCompletedIds()` (gdy aktywne `excludeCompleted`).
5. Losowanie zadania i inicjalizacja fazy 1. Gdy filtry nie zwrócą żadnego zadania, UI pokazuje jasny komunikat i pozwala zmienić filtry.

---

## 7. Szczegółowy plan realizacji dla agenta (kolejność kroków)

### Krok 1: Mały zestaw testowy i pionowy wycinek

* Przygotować `5–10` poprawnych, małych zadań testowych o różnorodnych cechach (co najmniej różne cele, motywy i typy ruchów); najpierw mogą być wpisane ręcznie, bez przetwarzania pełnego CSV ani pracy silnika.
* Zbudować i przetestować przepływ jednego zadania od diagnozy przez błąd i drzewko do profilaktyki; dodać wąskie testy reguł szachowych i przejść faz.
* Sprawdzać diagnozę przed błędem i ocenę po ruchu profilaktycznym. Odrzucać zadania, w których rozwiązujący już przed błędem ma istotną przewagę albo profilaktyka jej nie zapobiega, w tym zadania kończące się matem.
* Na tym etapie ładować dane lokalnie. Nie wymagać generatora shardów, GitHub Releases, GitHub Actions ani deployu.

### Krok 2: Warstwa danych i postęp lokalny

* Ujednolicić nazewnictwo pod **Puzzlo** (`DB_NAME = "puzzlo_db"`, `datasetId = "puzzlo-extended-tree"`).
* Dodać selektor małego zbioru obsługujący filtry `ratingMin/Max`, `goal`, `themes` (`AND`/`OR`) oraz `excludeCompleted`.
* Zaimplementować `IndexedDbProgressStore` i eksport/import JSON (`merge` / `replace`); cache manifestu i shardów odłożyć do etapu skalowania.

### Krok 3: Szachownica i silnik w przeglądarce

* W `BoardController.ts` użyć `makeFen(this.pos.toSetup())` z `chessops/fen` do serializacji pozycji.
* Zapewnić poprawne odtwarzanie pozycji wzdłuż `activePath` w fazie `tree` (z wyłączeniem ostatniego ruchu gracza do wykonania).
* Silnik WASM podłączyć tylko wtedy, gdy funkcja analizy w aplikacji jest wymagana; pipeline generowania zadań korzysta z lokalnego Stockfisha niezależnie od silnika przeglądarkowego.

### Krok 4: Integracja `ExtendedSessionMachine` z UI i hintami

* Rozszerzyć `HintType` o `"moveKind"` w `ExtendedSessionMachine.ts`.
* Obsłużyć wyświetlanie podpowiedzi (`themes`, `treeShape`, `moveKind`, `piece`, `goal`) z losowaniem bez powtórek.
* Po każdym ruchu w fazie 3/4 oraz po użyciu podpowiedzi zapisywać aktualny `PuzzleProgress` w `IndexedDbProgressStore`.
* Dodać widok drzewka/gałęzi (przełączanie otwartych wariantów w fazie 3).
* Rozszerzyć model drzewka i sesji o wiele poprawnych ruchów w jednym węźle, zanim zadania wymagające alternatywnych matów będą przedstawiane jako w pełni obsłużone.

### Krok 5: Pipeline, skalowanie i publikacja

* Dodać `precompute_shards.py`, walidator manifestu oraz testy (w tym `classify_move_kind` i przycinanie drzewka); reguły przycinania nie mogą usuwać odrębnych gałęzi tylko ze względu na identyczny pierwszy ruch.
* Wygenerować i zweryfikować niewielką próbkę przed przetworzeniem większego zbioru. Następnie zwiększać liczbę zadań etapami, aż do docelowych ok. `10 000`.
* Dopiero przy większym zbiorze dodać manifest, shardy, GitHub Actions i publikowanie w Releases. Przed publicznym wdrożeniem dodać PWA (manifest, ikony, Service Worker), potwierdzić licencje i skonfigurować GitHub Pages.

---

## 8. Kryteria akceptacji (Definition of Done)

### Kryteria pierwszego etapu

* Mały zbiór `5–10` zadań ładuje się lokalnie, a filtry i losowanie nie wymagają shardów.
* Można przejść wszystkie 4 fazy przynajmniej dla reprezentatywnych zadań, a postęp pozostaje po przeładowaniu strony.
* Testy sprawdzają legalność ruchów, przejścia faz i zapis/odczyt postępu; nie ma wymagania uruchamiania Stockfish WASM ani pipeline'u pełnej bazy.

### Kryteria etapu skalowania

* `validate_manifest.py --strict-warnings` przechodzi z kodem `0` (brak błędów `sha256`, `byteSize`, `count`, `goalCounts`, zakresów ratingu i duplikatów ID).
* Dla kategorii wymagających jednego dobrego ruchu drzewko spełnia progi unikalności. Zadania matowe mogą mieć wiele poprawnych ruchów, które należy reprezentować i akceptować; odrębnych gałęzi nie odrzuca się tylko ze względu na ten sam `moveUci`.
* Zbiór nie zawiera zadań, w których rozwiązujący miał istotną przewagę przed błędem. Ruch profilaktyczny zachowuje co najmniej równowagę według przyjętej heurystyki, także w zadaniach kończących się matem.
* Każdy ruch rozwiązania i `defensePhase` ma poprawne pole `moveKind`.
* Filtrowanie `rating` + `goal` + `themes` (`AND`/`OR`) nie zawiesza UI i nie pobiera shardów poza zakresem.
* Jeżeli silnik WASM jest częścią wydania, analizuje pozycję na żądanie na urządzeniu mobilnym bez błędów COOP/COEP.
* Eksport i ponowny import snapshotu JSON (`merge`) zachowuje postępy i presety.

---

## 9. Weryfikacja po wdrożeniu boarda i glifów (2026-12-27)

Zrealizowano:
* Plansza działa na oficjalnym `@lichess-org/chessground` 10.5.0 (te same assety i zachowanie co Lichess): współrzędne wewnątrz planszy, podświetlenia last-move/check/legal-dest, przeciąganie i klikanie, strzałki/kółka (`drawable`).
* Glify planszowe są SVG z modułu `glyph` Lichessa: `??`, `✓`, `✗`, czerwony `#` mata; wiele glifów na polu układa się jak na Lichessie (do 4, od prawej do lewej).
* Wykrywanie mata jest wspólne (`position.isCheckmate()`) dla planszy, historii i notacji.
* Usunięto zbędne teksty UI: nagłówek karty sesji (`YOUR SESSION`, `Calculate`/`Summary`, `01 / 04`), `CURRENT PUZZLE` i tytuł `Puzzle`, notę pod planszą oraz stopkę.

Do zaktualizowania w tym planie przed dalszym wdrożeniem:
* §5.1 — przykład kontraktu danych nie odpowiada obecnemu `src/domain/puzzle.ts` (faktycznie: `tree.lines: { id, moves[] }[]`, `hints: HintType[]`, `prophylaxisHints`, brak `defensePhase`/`eval*`). Trzeba wybrać: dopasować dokument do obecnego kontraktu albo traktować przykład jako docelowy i rozpisać migrację.
* §7 — nazwy plików `BoardController.ts` i `ExtendedSessionMachine.ts` nie istnieją; obecnie są `src/main.ts`, `src/chess/position.ts`, `src/chess/board-glyph.ts`, `src/session/session-machine.ts`. Etapy z `precompute_shards.py`, `validate_manifest.py` i WASM Stockfish są nadal przed nami.
* §3/5 — `hints.enabledTypes` / `phase4EnabledTypes` w planie vs tablice `hints` i `prophylaxisHints` w kodzie; ujednolicić nazwy i kontrakt.

Kolejne kroki, które można podjąć:
1. Podłączyć istniejące filtrowanie (`filterPuzzles`) do UI (rating, goal, motywy AND/OR, `excludeCompleted`) oraz presety i eksport/import JSON z `ProgressStore`.
2. Rozwinąć model drzewa wariantów z płaskich `tree.lines` na prawdziwe węzły z rozgałęzieniami odpowiedzi przeciwnika i wieloma akceptowanymi ruchami matowymi (zgodnie z §2 i §5).
3. Dodać zadania z `goal: 'draw'` (obecnie wszystkie demo są `win`) i objąć je testami.
4. Dokończyć pipeline danych (manifest, shardy, walidator) oraz PWA/Service Worker/WASM Stockfish z §4/§7.
