# Selektor motywów i custom sety — plan

## Cel

Dodać osobną podstronę do przeglądania/filtrowania zbioru 4367 zadań i uruchamiania treningu z wybranego zestawu, bez psucia obecnego widoku treningu (`?puzzle=...`, `/test1`–`/test8`).

## Wejście

- route bez przeładowania obecnego flow: np. `/?select` albo `/themes` z fallbackiem na `index.html` (do ustalenia przy implementacji; bezpieczniej na start `?select=themes` lub hash `#themes`, bo GitHub Pages nie wymaga wtedy 404.html),
- link „Wybierz motywy” w topbarze obecnej strony i link „Wróć do treningu” na podstronie,
- „Start selected set” losuje zadanie z przefiltrowanego zbioru i przechodzi do `?puzzle=<id>`, zapisując filtr w `sessionStorage`/URL, żeby „Następne zadanie” w treningu mogło losować z tego samego zestawu.

## Filtry

- **Motywy**: lista 73 motywów pogrupowana jak na Lichess (Phases, Motifs, Advanced, Mates, Mate themes, Special moves, Goals, Lengths, Origin), wyszukiwarka motywów, **licznik zadań przy każdym motywie**.
- **Tryb łączenia**: przełącznik `OR` / `AND`:
  - `OR`: zadanie pasuje, jeśli ma **którykolwiek** z zaznaczonych motywów,
  - `AND`: zadanie pasuje, jeśli ma **wszystkie** zaznaczone motywy.
  - Dla zaawansowanych można później dodać grupy `(A OR B) AND C`, ale MVP: jeden tryb na cały zestaw (zgodny z istniejącym `filterPuzzles`).
- **Dynamiczne liczniki motywów**:
  - najpierw liczymy pulę bazową po filtrach nietematycznych (rating, goal, liczba bierek, długość, faza, origin, excludeCompleted);
  - w `OR`: licznik przy motywie = liczba zadań z puli bazowej mających ten motyw; wynik seta = suma unii zaznaczonych,
  - w `AND`: licznik przy każdym motywie = liczba zadań z puli bazowej, które mają **wszystkie już zaznaczone motywy + ten motyw** (czyli „ile zostanie, jeśli go dodasz”); dla zaznaczonych pokazuje aktualne przecięcie,
  - liczniki przeliczają się natychmiast po każdym kliknięciu, zmianie `OR/AND` lub filtrze; wartości `0` w `AND` są **wyłączone** (nie można wybrać motywu, który wyzeruje set), a zestawy bez wyników mają zablokowany „Start selected set” i wyraźny komunikat „0 zadań — zmień filtry”,
  - przy zmianie z `AND` na `OR` lub zmianie filtrów zaznaczenia prowadzące do zera są automatycznie korygowane/wyświetlane jako niedostępne, żeby nigdy nie uruchomić pustego seta.
- **Liczba bierek** (w pozycji startowej zadania): `3–5`, `6–10`, `11–16`, `17–32` (można zaznaczyć wiele przedziałów = OR).
- **Rating**: suwak/min-max (obecny zakres ~800–2600).
- **Goal**: `all` / `win` / `draw`.
- **Długość**: one move / short / long / very long (to już tagi w `themes`, ale wygodniej jako osobny filtr).
- **Faza**: opening / middlegame / endgame (też tagi; można zgrupować).
- **Origin**: master / master vs master / super GM.
- **Wyklucz ukończone**: checkbox (domyślnie włączony przy treningu).
- **Wynik**: licznik „pasuje X z 4367” aktualizowany na żywo + pierwsze N wyników/karty z ID, ratingiem, goalem, motywami.
- **Panel boczny z licznikiem**: obok listy motywów sticky panel podsumowania tworzonego setu — duży licznik „X zadań w secie”, liczba wybranych motywów, tryb OR/AND, aktywne filtry i przycisk „Start selected set”; na mobile panel zwija się nad listą/na dole.

## Custom sety

- Zapis w `localStorage` (lub IndexedDB obok progresu): `{ id, name, createdAt, filters }`, gdzie `filters` to dokładnie stan selektora (motywy, tryb OR/AND, rating, goal, przedziały bierek, excludeCompleted).
- Operacje: zapisz bieżący filtr jako set, wczytaj, usuń, zmień nazwę, duplikuj; lista setów widoczna na podstronie.
- Udostępnianie: URL z parametrami filtra (np. `?select=themes&themes=fork,pin&mode=and&pieces=11-16,17-32`) pozwala otworzyć/udostępnić set bez zapisu lokalnego.
- Domyślne presety: „Wszystkie”, „Maty w 1”, „Widełki lub pin”, „Końcówki ≤10 bierek”, „Remisy / equality”, „Tylko nieukończone”.

## Architektura

- `src/data/filter-puzzles.ts`: rozszerzyć `PuzzleFilters` o `pieceCountMin/Max` (lub `pieceCountBuckets`), `themeMode`, `rating`, `goal`, `excludeCompleted`; dodać czystą funkcję `matchesFilters` / `filterPuzzles` i testy dla OR/AND, bierek, ratingu.
- `src/puzzle-browse.ts` (lub `src/ui/selector-page.ts`): render podstrony, stan filtrów, obsługa zdarzeń, zapis custom setów, licznik wyników.
- `src/session/queue.ts` (opcjonalnie): przechowywanie aktywnego zestawu w `sessionStorage`, losowanie następnego zadania z zestawu z pominięciem aktualnego/ukończonych.
- `src/main.ts`: w `startApplication()` sprawdzić route selektora przed wyborem losowego zadania; link w topbarze; nie zmieniać logiki `/test1`–`/test8` ani `?puzzle=`.
- Style w `src/styles.css`: siatka kart motywów, chipy, sticky panel filtrów na mobile, responsywność 1 kolumna na telefonie.

## Pomysły „fajne” na później

- Podgląd liczby wyników per motyw przy zaznaczaniu (już mamy statystyki).
- „Trenuj tylko błędne/ukończone” i „Powtórki” na bazie `ProgressStore`.
- Zestawy dynamiczne: „Losowe 20 z filtra”, „Wszystkie nieukończone z motywu”.
- Ulubione zadania / gwiazdki i własne notatki do zadania.
- Historia sesji treningu z filtrem (ile zadań z danego seta ukończone).
- Sortowanie wyników i miniatury pozycji po blunderze.
- Eksport/import custom setów JSON (jak progres).
- Skróty klawiszowe i deep-link do pojedynczego seta.

## Kroki wdrożenia (MVP)

1. Rozszerzyć model filtrów + testy jednostkowe (OR/AND, piece count, rating, goal).
2. Dodać route/selektor i render listy motywów w grupach Lichess + licznik wyników.
3. Dodać zapis/wczytanie custom setów i presetów.
4. Dodać „Start selected set” + losowanie kolejnych zadań z aktywnego zestawu.
5. Testy UI: OR vs AND, filtr bierek, zapis seta, start z filtra, powrót do treningu.
6. Dopracować mobile/CSS i link w topbarze.
