# Ekspansja bazy zadań Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rozszerzyć lokalny zbiór z 176 do **3000** zadań łącznie (twarde minimum 1000, stretch 5000) pokrywających wszystkie 73 tagi motywów Lichess, z w pełni zweryfikowanymi liniami głównymi, profilaktyką i dopisanymi liniami bocznymi.

**Architecture:** Nowy, wznawialny pipeline w `scripts/puzzle-expansion/` czyta całą bazę Lichess strumieniowo (zstd + CSV), wybiera kandydatów z kwotami na wszystkie motywy (w tym pool generic-only), filtruje ich Stockfishem `go depth 16` (`MultiPV=2`), twardo weryfikuje tym samym `go depth 16` (`MultiPV=2`), a po akceptacji generuje i weryfikuje linie boczne (`go depth 16`, `MultiPV=3` dla obron), pobiera historię PGN z cache i scala wynik z istniejącym zbiorem. Logika weryfikacji i generowania linii jest czysta i testowana z wstrzykiwanym silnikiem; CLI obsługuje checkpointy, równoległość i limit czasu. Opcjonalny audyt `movetime 3000` może służyć wyłącznie do wyrywkowej kontroli przyjętych zadań.

**Tech Stack:** TypeScript (Node 26, `tsx`), `chessops`, `node:zlib` (zstd), istniejący `UciEngine`/nowy MultiPV wrapper, Vitest, lokalny Stockfish przez `STOCKFISH_PATH`.

**Spec:** `docs/superpowers/specs/2027-01-01-puzzle-expansion-design.md`

## Global Constraints

- Kontrakt `Puzzle` z `src/domain/puzzle.ts` bez zmian; linie główne i boczne zaczynają się po `start.blunderUci`.
- Weryfikacja: `go depth 16`, `MultiPV = 2` (szybki filtr i twarda weryfikacja); linie boczne: `go depth 16`, `MultiPV = 3` dla obron i `MultiPV = 2` dla kontynuacji rozwiązującego. Opcjonalny audyt `go movetime 3000` nie jest wymagany do przyjęcia zadania.
- Silnik: jeden wątek, `Hash 128`, wersja Stockfisha i ustawienia zapisywane w raporcie; domyślny limit w konfiguracji to `{ kind: 'depth', depth: 16 }`.
- Progi: diagnoza `±150 cp`; wygrana pozycyjna `PV1 >= +300 cp` i `PV2 <= 0`; mat `PV1` mate i `PV2 <= 0`; remis `|score| <= 50 cp` i `PV1 - PV2 >= 250 cp`; profilaktyka wg diagnozy (`balanced`: `PV1-PV2 >= 250`; przewaga: `PV2 <= 0`); spadek oceny strony blunderu co najmniej `150 cp`.
- Limity: linia `<= 15` półruchów; `<= 4` linie na zadanie (`main` + max 3 `branch-N`); max 2 alternatywne obrony na węzeł; wszystkie ruchy unikalne dla rozwiązującego wg reguł celu.
- Nie używamy filtra `mateIn5`/`veryLong`; pokrywamy wszystkie 73 tagi Lichess i osobny pool generic-only (2 458 416 wierszy).
- Wszystkie pliki robocze/cache w `build-data/expansion/`; PGN nie są commitowane.
- Istniejące 176 zadań zachowuje kolejność i numery; nowe dopisywane na końcu.
- Komentarze w `.ts` po angielsku; dokumentacja i raporty planistyczne po polsku.
- Ukryte `/test1`–`/test8` pozostają nietknięte.

## Review Focus

- **Remisy przy `depth 16`:** stała głębokość jest odtwarzalna tylko dla tej samej wersji Stockfisha i ustawień; pozycje blisko progu `±50 cp` lub `PV1-PV2 = 250 cp` na horyzoncie 16 mogą być niepewne, więc weryfikator odrzuca wyniki zbyt blisko progów zamiast zaokrąglać na korzyść, a raport zapisuje wersję silnika i ustawienia.
- **Mat vs wygrana pozycyjna:** linia kończąca się matem musi mieć wymuszony mat i brak drugiego mata/wygrywającego ruchu (`PV2 <= 0`); linia nie-matowa nie może kończyć się patem/niewystarczającym materiałem przy `goal: win`.
- **Boczne linie:** alternatywna obrona nie może wprowadzić pozycji, w której ruch rozwiązującego nie jest unikalny; taka gałąź jest odrzucana, a linia główna zostaje.
- **Historia PGN:** PGN z Lichess musi po odtworzeniu dawać dokładnie `start.fen`; inaczej zadanie do kwarantanny.
- **Deduplikacja i numery:** scalenie nie może zmienić kolejności istniejących 176 zadań ani ID ukrytych testów; duplikat ID lub identycznej linii odrzucamy.

---

### Task 1: Szkielet pipeline'u, typy i konfiguracja CLI

**Files:**
- Create: `scripts/puzzle-expansion/types.ts`
- Create: `scripts/puzzle-expansion/config.ts`
- Create: `scripts/puzzle-expansion/paths.ts`
- Create: `scripts/expand-puzzles.ts`
- Modify: `package.json:scripts`
- Test: `tests/puzzle-expansion/config.test.ts`

**Interfaces:**
- Consumes: brak.
- Produces: `type EngineLimit = { kind: 'depth'; depth: number } | { kind: 'movetime'; movetimeMs: number }`; `ExpansionConfig { stockfishPath: string; dbPath: string; workDir: string; quickLimit: EngineLimit; verifyLimit: EngineLimit; branchLimit: EngineLimit; auditMovetimeMs?: number; branchMultiPv: number; targetCount: number; deadline?: string; concurrency: number }`; `readConfig(env: NodeJS.ProcessEnv): ExpansionConfig`; `candidatePath(config)`, `quickPassPath(config)`, `verifiedPath(config)`, `withLinesPath(config)`, `reportPath(config)`; CLI `scripts/expand-puzzles.ts` z komendą `npm run expand:puzzles -- <stage>`.

- [ ] **Step 1:** Napisz test `tests/puzzle-expansion/config.test.ts` sprawdzający domyślne wartości (`quickLimit: { kind: 'depth', depth: 16 }`, `verifyLimit: { kind: 'depth', depth: 16 }`, `branchLimit: { kind: 'depth', depth: 16 }`, `branchMultiPv: 3`, `targetCount: 3000`) oraz błąd przy braku `STOCKFISH_PATH`.
- [ ] **Step 2:** Uruchom `npx vitest run tests/puzzle-expansion/config.test.ts` — ma się wywalić na braku modułu.
- [ ] **Step 3:** Zaimplementuj `types.ts`, `config.ts` (`readConfig` waliduje liczby całkowite i ścieżki), `paths.ts` (wszystko pod `build-data/expansion/`) oraz `scripts/expand-puzzles.ts` (dispatch etapów, na razie `throw new Error('not implemented')`); dodaj skrypt `"expand:puzzles": "tsx scripts/expand-puzzles.ts"`.
- [ ] **Step 4:** Uruchom test i `npx tsc --noEmit` — PASS.
- [ ] **Step 5:** Commit: `feat: scaffold puzzle expansion pipeline`.

### Task 2: Strumieniowy odczyt bazy Lichess i mapowanie motywów

**Files:**
- Create: `scripts/puzzle-expansion/lichess-db.ts`
- Create: `scripts/puzzle-expansion/themes.ts`
- Test: `tests/puzzle-expansion/lichess-db.test.ts`

**Interfaces:**
- Consumes: `node:zlib.createZstdDecompress`, `node:fs`.
- Produces: `interface LichessPuzzleRow { id: string; fen: string; moves: string[]; rating: number; ratingDeviation: number; popularity: number; nbPlays: number; themes: string[]; gameUrl: string }`; `function* readLichessDb(path: string): Generator<LichessPuzzleRow>`; `function normalizeTheme(raw: string): string`; `const GENERIC_THEMES: ReadonlySet<string>`; `function isGenericOnly(themes: readonly string[]): boolean`; `function hasLegalPrefix(row: LichessPuzzleRow): boolean`.

- [ ] **Step 1:** Napisz testy z małym plikiem CSV (bez kompresji lub z `zstd` w fixture) sprawdzające: parsowanie nagłówka Lichess, `normalizeTheme('backRankMate') === 'back rank mate'`, mapowanie `mate -> checkmate`, `isGenericOnly(['endgame','short','mateIn5']) === true`, `isGenericOnly(['fork','endgame']) === false`, odrzucenie nielegalnego ruchu w `hasLegalPrefix`.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Zaimplementuj strumień CSV bez wczytywania całości do pamięci (poprawnie obsłuż przecinki w `OpeningTags`, ignoruj kolumny po `Themes`), walidację legalności przez `positionFromFen`/`applyUci` z `src/chess/position.ts`, mapowanie 73 tagów i listę `GENERIC_THEMES` zgodną z design doc.
- [ ] **Step 4:** Uruchom test — PASS. Dodatkowo sprawdź ręcznie `npx tsx -e "import { readLichessDb } from './scripts/puzzle-expansion/lichess-db.ts'; ..."` na pierwszym wierszu prawdziwej bazy.
- [ ] **Step 5:** Commit: `feat: stream Lichess puzzle database and normalize themes`.

### Task 3: Selekcja kandydatów z kwotami na wszystkie motywy i generic-only

**Files:**
- Create: `scripts/puzzle-expansion/candidates.ts`
- Test: `tests/puzzle-expansion/candidates.test.ts`

**Interfaces:**
- Consumes: `LichessPuzzleRow`, `isGenericOnly`, `hasLegalPrefix`.
- Produces: `interface CandidateRow extends LichessPuzzleRow { matchedThemes: string[] }`; `selectCandidates(rows: Iterable<LichessPuzzleRow>, options: { quotaPerTheme: number; genericQuota: number; ratingMin: number; ratingMax: number }): { candidates: CandidateRow[]; themeCounts: Record<string, number> }`; `qualityScore(row: LichessPuzzleRow): number`.

- [ ] **Step 1:** Testy: filtr ratingu 800–2600, długość `moves.length` 2–16, odrzucenie `ratingDeviation > 150`, każdy z 73 tagów ma kandydatów przy małym fixture, rzadki tag nie jest wypychany przez popularny, pool generic-only dostaje osobną kwotę, kandydat nie występuje dwa razy.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja: jeden przebieg po wierszach, heapq/top-K per motyw z podziałem na 4 koszyki ratingu, `qualityScore` łączy `popularity`, `log1p(nbPlays)`, `-ratingDeviation`; generic-only trafia do `GENERIC_POOL`. CLI `stage=candidates` zapisuje `candidates.jsonl` i `theme-counts.json` w `workDir`.
- [ ] **Step 4:** Uruchom test — PASS.
- [ ] **Step 5:** Commit: `feat: select expansion candidates across all themes`.

### Task 4: Klient Stockfish MultiPV z cache i parserem wyników

**Files:**
- Create: `scripts/puzzle-expansion/multipv-engine.ts`
- Test: `tests/puzzle-expansion/multipv-engine.test.ts`

**Interfaces:**
- Consumes: `spawn` (Node), `parseUci`/FEN z `chessops`.
- Produces: `interface PvLine { move: string; scoreForMoverCp: number; mateIn?: number; pv: string[] }`; `interface MultiPvAnalysis { fen: string; depth: number; pvs: PvLine[] }`; `interface MultiPvEngineOptions { path: string; threads?: number; hashMb?: number; limit: EngineLimit; multipv: number }`; `class MultiPvEngine { constructor(options); analyze(fen: string): Promise<MultiPvAnalysis>; describeEngine(): Promise<{ name: string; options: { threads: number; hashMb: number; multipv: number; limit: EngineLimit } }>; analyzeCached(fen: string, cache: Map<string, Promise<MultiPvAnalysis>>): Promise<MultiPvAnalysis>; close(): Promise<void> }`; funkcja czysta `parseMultiPvInfo(lines: string[], fen: string): PvLine[]`.

- [ ] **Step 1:** Testy parsera: dwa `multipv`, oba `score cp` i `score mate`, znak oceny z perspektywy strony na posunięciu (`score` z UCI jest z perspektywy strony na posunięciu), odrzucenie `lowerbound`/`upperbound`, wybór najgłębszej oceny per `multipv`, poprawny `bestmove`; test komendy limitu: `depth 16` daje `go depth 16`, opcjonalny `movetime 3000` daje `go movetime 3000`.
- [ ] **Step 2:** Test `MultiPvEngine` z podstawionym skryptem/fejkowym procesem (lub sam parser + test integracyjny pomijany bez `STOCKFISH_PATH`) — FAIL.
- [ ] **Step 3:** Implementacja: start procesu, `uci`, `setoption name MultiPV value N`, `Threads`, `Hash`, `ucinewgame/isready`, `go depth 16` dla `limit.kind === 'depth'` lub `go movetime X` dla audytu, zbieranie linii `info`, `bestmove`, timeout 90 s (dla `depth 16` zwykle <1 s, ale zostaw zapas na ciężkie pozycje), `close()` z `quit`, `describeEngine()` zwraca `id name` z UCI; cache po kluczu `${fen}|${multipv}|${JSON.stringify(limit)}`.
- [ ] **Step 4:** Uruchom testy — PASS.
- [ ] **Step 5:** Commit: `feat: add MultiPV Stockfish client for expansion`.

### Task 5: Weryfikator linii głównej, celu, diagnozy i profilaktyki

**Files:**
- Create: `scripts/puzzle-expansion/verify.ts`
- Test: `tests/puzzle-expansion/verify.test.ts`

**Interfaces:**
- Consumes: `MultiPvAnalysis`, `CandidateRow`, `positionFromFen`, `applyUci`, `classifyWhiteScore`.
- Produces: `type AnalysisProvider = (fen: string) => Promise<MultiPvAnalysis>`; `interface VerifyOptions { quick: boolean }`; `type VerifyResult = { ok: true; goal: PuzzleGoal; diagnosis: Diagnosis; prophylaxisUci: string; line: string[] } | { ok: false; reason: string }`; `async function verifyCandidate(row: CandidateRow, analyze: AnalysisProvider, options: VerifyOptions): Promise<VerifyResult>`; czyste helpery `solverScoreFromAnalysis`, `isUniqueSolverMove`, `isDrawMoveUnique`, `verifyProphylaxis`.

- [ ] **Step 1:** Testy z fejkowym `analyze` (mapa FEN → `MultiPvAnalysis`): akceptacja wygranej matowej, wygranej pozycyjnej, remisu przez niewystarczający materiał/pat, odrzucenie drugiego dobrego ruchu (`PV2 > 0` lub za mały zapas w remisie), odrzucenie przewagi rozwiązującego przed błędem, odrzucenie profilaktyki nieunikalnej, odrzucenie zbyt małego spadku oceny po błędzie (<150 cp), odrzucenie linii dłuższej niż 15, odrzucenie niepewnych progów remisowych.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja reguł wg spec §2: analiza pozycji przed błędem (`depth 16`, `MultiPV=2`) daje diagnozę i `prophylaxisUci = PV1`; analiza po błędzie (`depth 16`, `MultiPV=2`) daje `goal` i pierwszy ruch; pętla po wszystkich ruchach rozwiązującego w linii (co drugi indeks) sprawdza unikalność i próg; sprawdzenie terminalne na końcu linii; spadek oceny strony blunderu; `quick` sprawdza tylko pozycję przed błędem, po błędzie i pierwszy ruch rozwiązującego, `full` sprawdza całą linię. Wszystkie analizy pochodzą z providera skonfigurowanego na `depth 16`, `MultiPV=2`.
- [ ] **Step 4:** Uruchom testy — PASS.
- [ ] **Step 5:** Commit: `feat: verify candidate puzzles at depth 16`.

### Task 6: Generator i weryfikacja linii bocznych

**Files:**
- Create: `scripts/puzzle-expansion/side-lines.ts`
- Test: `tests/puzzle-expansion/side-lines.test.ts`

**Interfaces:**
- Consumes: `AnalysisProvider` skonfigurowany na `depth 16` (`MultiPV=3` dla obron, `MultiPV=2` dla kontynuacji), reguły z `verify.ts`.
- Produces: `interface SideLineResult { lines: PuzzleLine[]; rejected: Array<{ lineId: string; reason: string }> }`; `async function buildSideLines(puzzle: { startFen: string; blunderUci: string; goal: PuzzleGoal; mainLine: string[]; existingLines?: PuzzleLine[] }, analyze: AnalysisProvider): Promise<SideLineResult>`; czyste helpery `alternativeDefenses(analysis, usedMove): string[]`, `lineKey(moves: readonly string[]): string`, `dedupeLines(lines, goal, startFen, blunderUci)`.

- [ ] **Step 1:** Testy z fejkowym silnikiem: generuje `branch-2` dla alternatywnej obrony, kontynuuje najlepszymi ruchami do końca wg celu, odrzuca gałąź gdy ruch rozwiązującego nie jest unikalny, odrzuca duplikat sekwencji, deduplikuje maty po pozycji końcowej zachowując dłuższą linię, respektuje max 4 linie i max 15 półruchów, nie dodaje gałęzi dla pozycji zakończonej, akceptuje min. 1 alternatywną obronę na węzeł (max 2).
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja: chodzenie po węzłach przeciwnika w linii głównej (po ruchach rozwiązującego) i już zaakceptowanych gałęziach; analiza pozycji obrony `depth 16`, `MultiPV=3`, wybór do 2 obron różnych od użytej; dla każdej obrony pętla: ruch rozwiązującego z `depth 16`, `MultiPV=2` i test unikalności, warunek stopu celu (mat/pat/niewystarczający materiał lub próg oceny po ruchu rozwiązującego), w przeciwnym razie najlepsza obrona z `PV1`; ID `branch-N` z wolnym numerem; limity i deduplikacja.
- [ ] **Step 4:** Uruchom testy — PASS.
- [ ] **Step 5:** Commit: `feat: enrich verified puzzles with side lines`.

### Task 7: Historia partii z PGN Lichess i cache

**Files:**
- Create: `scripts/puzzle-expansion/lichess-history.ts`
- Test: `tests/puzzle-expansion/lichess-history.test.ts`

**Interfaces:**
- Consumes: `chessops/pgn` (`parsePgn`), `chessops/san` (`parseSan`), `positionFromFen`, `makeFen`, `applyUci`.
- Produces: `function gameIdFromUrl(url: string): string | undefined`; `function historyUciFromPgn(pgn: string, startFen: string): string[]`; `interface HistoryFetchResult { historyUci: string[]; sourceGameUrl: string }`; `class LichessHistoryResolver { constructor(options: { cacheDir: string; fetchImpl?: typeof fetch; delayMs?: number }); resolve(gameUrl: string, startFen: string): Promise<HistoryFetchResult | undefined> }`.

- [ ] **Step 1:** Testy na uchwyconym PGN (fixture): odtwarza historię do `start.fen`, poprawnie mapuje `GameUrl` `https://lichess.org/game/{id}/{color}#{ply}` na `sourceGameUrl` z `#(ply-1)`, zwraca `undefined` gdy PGN nie dochodzi do `start.fen`, używa cache bez ponownego fetchu, ponawia z backoffem po błędzie.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja: pobieranie `https://lichess.org/game/export/{id}.pgn?evals=false&clocks=false` z `Accept: application/x-chess-pgn`, cache `build-data/expansion/games/{id}.pgn`, parsowanie PGN i odtwarzanie SAN do FEN startowego; przy niepowodzeniu `undefined` (kandydat do kwarantanny).
- [ ] **Step 4:** Uruchom testy — PASS.
- [ ] **Step 5:** Commit: `feat: resolve Lichess game history from cached PGN`.

### Task 8: `derive-themes` — tylko pewne tagi mechaniczne (opcjonalnie)

**Files:**
- Create: `scripts/puzzle-expansion/derive-themes.ts`
- Test: `tests/puzzle-expansion/derive-themes.test.ts`

**Interfaces:**
- Consumes: `positionFromFen`, `applyUci`, `parseUci`, `chessops`.
- Produces: `type DerivedTheme = 'promotion' | 'underPromotion' | 'castling' | 'enPassant' | 'doubleCheck' | 'discoveredCheck' | 'quietMove'`; `function deriveThemes(puzzle: { startFen: string; blunderUci: string; lines: PuzzleLine[]; goal: PuzzleGoal }): DerivedTheme[]`; `function mergeThemes(original: readonly string[], derived: readonly DerivedTheme[]): string[]`.

- [ ] **Step 1:** Testy: promocja i underpromotion, roszada, en passant, podwójny szach, odkryty szach, cichy ruch; brak duplikatów po `mergeThemes`; oryginalne tagi Lichess mają pierwszeństwo i nie są usuwane ani nadpisywane (np. `promotion` z bazy nie jest duplikowane); tagi generyczne zostają; żaden tag taktyczny (`fork`, `pin`, `skewer`, `sacrifice`, `backRankMate`) nie jest generowany.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja wyłącznie dla pewników mechanicznych: promocja/flaga promocji, roszada (ruch króla o dwa pola), bicie w przelocie (pion bije na pole `epSquare`), podwójny szach (po ruchu szachują co najmniej dwie figury), odkryty szach (figura, która nie wykonała ruchu, szachuje po odsłonięciu linii), cichy ruch (brak bicia, promocji i szacha po ruchu). `mergeThemes` zachowuje oryginalne tagi i dodaje tylko brakujące. Nie implementuj `fork`, `pin`, `skewer`, `sacrifice`, `backRankMate` — zostają odłożone.
- [ ] **Step 4:** Uruchom testy — PASS.
- [ ] **Step 5:** Commit: `feat: derive only exact structural puzzle themes`.

### Task 9: Orkiestrator etapów, checkpointy, równoległość i raport

**Files:**
- Create: `scripts/puzzle-expansion/pipeline.ts`
- Test: `tests/puzzle-expansion/pipeline.test.ts`
- Modify: `scripts/expand-puzzles.ts`

**Interfaces:**
- Consumes: wszystkie moduły zadań 2–8.
- Produces: `async function runCandidates(config)`, `runQuickPass(config)`, `runVerify(config)`, `runSideLines(config)`, `runHistory(config)`, `runAll(config)`; formaty JSONL z polami `id`, `status`, `reason`, `puzzle?`; `interface ExpansionReport { generatedAt: string; targetCount: number; engine: { name: string; threads: number; hashMb: number; multipv: number; limit: EngineLimit }; counts: {...}; themesCovered: string[]; genericOnlyAccepted: number; multiLinePuzzles: number; rejectedByReason: Record<string, number>; quarantined: string[] }`.

- [ ] **Step 1:** Testy integracyjne na małym fixture DB i fejkowym silniku: `runQuickPass` pomija już przetworzone ID, `runVerify` czyta tylko pass, zapisuje wyniki atomowo (tmp + rename), `runSideLines` dopisuje linie, `runHistory` pomija nieudane do kwarantanny, raport zawiera liczności i motywy; test limitu czasu kończy po deadline bez utraty checkpointów.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja orkiestracji z pulą workerów (`concurrency`), cache analiz dzielonym per worker, throttle dla Lichess, wznawianiem, zapisem `engine.name` i ustawień w raporcie oraz CLI `npm run expand:puzzles -- candidates|quick|verify|lines|history|all|report`. Domyślne limity z `config` to `depth 16`, `MultiPV=2` (linie: `MultiPV=3`).
- [ ] **Step 4:** Uruchom testy — PASS.
- [ ] **Step 5:** Commit: `feat: orchestrate resumable puzzle expansion pipeline`.

### Task 10: Audyt istniejących 176 zadań przy `depth 16` (`MultiPV = 2`)

**Files:**
- Create: `scripts/puzzle-expansion/audit-existing.ts`
- Test: `tests/puzzle-expansion/audit-existing.test.ts`

**Interfaces:**
- Consumes: `puzzles` z `src/data/puzzles`, `verifyCandidate`/reguły, `MultiPvEngine` z `{ kind: 'depth', depth: 16 }`, `MultiPV=2`.
- Produces: `buildCandidateFromExisting(puzzle: Puzzle): CandidateRow`; CLI `stage=audit` zapisuje `existing-audit.json` z listą PASS/FAIL, powodami i wersją silnika; opcjonalny `--timed-audit` używa `{ kind: 'movetime', movetimeMs: 3000 }` tylko do porównawczej próbki; nie modyfikuje `src/data/puzzles.ts`.

- [ ] **Step 1:** Test buduje `CandidateRow` z istniejącego zadania (blunder, linia główna, profilaktyka) i sprawdza, że funkcja nie traci pól `themes`/`rating`/`id`.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja + uruchomienie audytu `depth 16`, `MultiPV=2` (równolegle na 12 workerach) na istniejącym zbiorze; wynik zapisz w raporcie jako listę ostrzeżeń do decyzji człowieka, bez automatycznego usuwania. Opcjonalnie uruchom próbkę `movetime 3000` na 20 zadaniach i dopisz różnice do raportu.
- [ ] **Step 4:** Uruchom test — PASS; zapisz raport audytu w `build-data/expansion/existing-audit.json`.
- [ ] **Step 5:** Commit: `feat: audit existing puzzles at depth 16`.

### Task 11: Nocny pełny skan, uzupełnianie kwot i linie boczne

**Files:**
- Modify: `build-data/expansion/*` (wyniki, ignorowane przez git)
- Create: `docs/superpowers/plans/2027-01-01-expansion-report.md` (wynik końcowy, liczby)

- [ ] **Step 1:** Uruchom `npm run expand:puzzles -- candidates` (pełna baza, wszystkie 73 motywy + generic-only) i sprawdź `theme-counts.json` — każdy tag ma >= 1 kandydata.
- [ ] **Step 2:** Uruchom `npm run expand:puzzles -- quick`, potem `verify`, potem `lines` (`depth 16`, `MultiPV=2`, linie `MultiPV=3`) z równoległością 12 i limitem czasu; monitoruj raport, doładowuj kolejne porcje kandydatów dla motywów poniżej minimum i dla ogólnego celu **3000** (min. 1000, stretch 5000).
- [ ] **Step 3:** Uruchom `history` dla przyjętych zadań; sprawdź liczbę kwarantanny (powinna być mała; ponów nieudane). Opcjonalnie zrób wyrywkowy audyt 20–50 przyjętych zadań `movetime 3000` i zapisz rozbieżności w raporcie.
- [ ] **Step 4:** Zweryfikuj raport: >= 1000 (cel 3000, stretch 5000) zadań, wszystkie 73 tagi pokryte, >= 1 `genericOnlyAccepted`, >= 1000 zadań ma >= 2 linie (co najmniej 25% zbioru; naturalny sufit wynika z zadań jednoruchowych i wymogu unikalnej odpowiedzi rozwiązującego), brak duplikatów ID/linii, wszystkie linie <= 15 półruchów; raport zawiera wersję Stockfisha i `depth 16`/`MultiPV=2`.
- [ ] **Step 5:** Zapisz tabelę wyników w `docs/superpowers/plans/2027-01-01-expansion-report.md`, z podziałem na goal/diagnosis/motywy/linie i listą odrzuceń.

### Task 12: Scalanie ze zbiorem, testy niezmienników i dokumentacja

**Files:**
- Create: `scripts/puzzle-expansion/merge-puzzles.ts`
- Modify: `src/data/puzzles.ts`
- Modify: `tests/puzzles.test.ts`
- Modify: `README.md`
- Test: `tests/puzzle-expansion/merge-puzzles.test.ts`

**Interfaces:**
- Consumes: `puzzles` (stare), `with-lines.jsonl` + historii, `deriveThemes`, `mergeThemes`.
- Produces: `mergePuzzleSets(existing: readonly Puzzle[], incoming: readonly Puzzle[]): Puzzle[]` (zachowuje kolejność istniejących, odrzuca duplikaty ID, dopisuje nowe sortowane po `rating`, `id`); wynik zapisuje do `src/data/puzzles.ts` w formacie zgodnym z ESLint/Prettier projektu.

- [ ] **Step 1:** Testy `mergePuzzleSets`: istniejące 176 zostaje na początku z tymi samymi numerami; nowe ID unikalne; duplikat ID odrzucony; sortowanie nowych; wszystkie nowe mają `hints` i `prophylaxisHints`.
- [ ] **Step 2:** Uruchom test — FAIL.
- [ ] **Step 3:** Implementacja merge, wygenerowanie nowego `src/data/puzzles.ts`; w `tests/puzzles.test.ts` zamień sztywne `176/171/98/78/56/242` na niezmienniki: `puzzles.length >= 1000` (cel 3000), wszystkie ID unikalne, każdy z 73 tagów Lichess obecny wśród `themes`, co najmniej 25% multi-line (oraz >= 1000 zadań multi-line), każda linia legalna, wszystkie `validatePuzzleSet`, brak zmian w `test-puzzles.ts`; zaktualizuj README z nowymi liczbami i opisem pipeline'u.
- [ ] **Step 4:** Uruchom `npm run check` — wszystkie testy PASS; sprawdź losowo 5 nowych zadań w UI (lub testach UI) w tym co najmniej jedno z linią boczną.
- [ ] **Step 5:** Commit: `feat: merge expanded verified puzzle corpus`.

---

## Self-review checklist

- **Spec coverage:** wszystkie 73 motywy + generic-only (Task 2–3, 11), weryfikacja `depth 16`/`MultiPV=2` (Task 4–5, 10), linie boczne (Task 6, 11), opcjonalne pewne tagi mechaniczne (Task 8), historia/PGN (Task 7), scalenie/testy (Task 12).
- **Typy:** `AnalysisProvider`, `MultiPvAnalysis`, `PvLine`, `CandidateRow`, `SideLineResult`, `ExpansionConfig` są zdefiniowane w Tasks 1–6 i używane spójnie w Tasks 7–12.
- **Review focus:** pokryte testami w Taskach 5, 6, 7, 10 i 12.
