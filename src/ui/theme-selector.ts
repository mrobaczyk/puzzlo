import { puzzles } from '../data/puzzles';
import {
  PIECE_COUNT_BUCKETS,
  chooseRandomPuzzle,
  filterPuzzles,
  type PieceCountBucket,
  type PuzzleFilters,
} from '../data/filter-puzzles';
import {
  MAX_RATING,
  MIN_RATING,
  createCustomSet,
  defaultPuzzleFilters,
  describeFilters,
  loadCustomSets,
  normalizeFilters,
  persistCustomSets,
  saveActiveSet,
  type CustomPuzzleSet,
} from '../data/custom-sets';
import { THEME_GROUPS, allGroupedThemes } from '../data/theme-groups';
import { escapeHtml } from './feedback';

export interface ThemeSelectorOptions {
  completedIds: ReadonlySet<string>;
  baseUrl: string;
  onStartPuzzle: (puzzleId: string) => void;
}

function formatThemeLabel(theme: string): string {
  if (theme === 'attacking f2 f7') return 'Attacking f2 or f7';
  if (theme === 'mate in 5') return 'Mate in 5+';
  if (theme === 'one move') return 'One-move puzzle';
  if (theme === 'super gm') return 'Super GM games';
  return `${theme.charAt(0).toUpperCase()}${theme.slice(1)}`;
}

export function renderThemeSelector(root: HTMLElement, options: ThemeSelectorOptions): void {
  let filters = normalizeFilters(defaultPuzzleFilters());
  let search = '';
  let message = '';
  let customSets: CustomPuzzleSet[] = loadCustomSets();

  const themeList = allGroupedThemes();
  const themeButtons = new Map<string, HTMLButtonElement[]>();

  root.innerHTML = `
    <div class="app-shell selector-shell">
      <header class="topbar">
        <a class="brand" href="${escapeHtml(options.baseUrl)}" aria-label="Back to Puzzlo training">
          <span class="brand-mark">P</span>
          <span>puzzlo</span>
        </a>
        <span class="topbar-title">Puzzle selector</span>
        <div class="topbar-meta">
          <span class="completed-count">${options.completedIds.size} completed</span>
        </div>
      </header>
      <main class="selector-layout">
        <section class="selector-main">
          <section class="selector-card selector-controls" aria-label="Filters">
            <div class="selector-control-row">
              <label class="selector-field selector-search">
                <span>Search themes</span>
                <input id="theme-search" type="search" placeholder="fork, mate, endgame..." autocomplete="off" />
              </label>
              <div class="selector-field">
                <span>Theme match</span>
                <div class="selector-mode" role="group" aria-label="Theme match mode">
                  <button type="button" class="mode-button" data-theme-mode="or">Any (OR)</button>
                  <button type="button" class="mode-button" data-theme-mode="and">All (AND)</button>
                </div>
              </div>
            </div>
            <div class="selector-control-row">
              <label class="selector-field">
                <span>Goal</span>
                <select id="selector-goal">
                  <option value="all">All</option>
                  <option value="win">Win</option>
                  <option value="draw">Draw</option>
                </select>
              </label>
              <label class="selector-field selector-rating">
                <span>Rating</span>
                <span class="selector-rating-inputs">
                  <input id="rating-min" type="number" min="${MIN_RATING}" max="${MAX_RATING}" step="50" value="${MIN_RATING}" aria-label="Minimum rating" />
                  <span>–</span>
                  <input id="rating-max" type="number" min="${MIN_RATING}" max="${MAX_RATING}" step="50" value="${MAX_RATING}" aria-label="Maximum rating" />
                </span>
              </label>
              <label class="selector-checkbox">
                <input id="exclude-completed" type="checkbox" checked />
                <span>Exclude completed</span>
              </label>
            </div>
            <div class="selector-control-row">
              <div class="selector-field">
                <span>Pieces on board (start position)</span>
                <div class="piece-buckets" role="group" aria-label="Piece count in start position">
                  ${PIECE_COUNT_BUCKETS.map(
                    (bucket) =>
                      `<button type="button" class="piece-bucket" data-piece-bucket="${bucket.id}" aria-pressed="false">${bucket.label}</button>`,
                  ).join('')}
                </div>
              </div>
            </div>
          </section>

          <div id="theme-groups" class="theme-groups">
            ${THEME_GROUPS.map(
              (group) => `
                <section class="theme-group" data-theme-group="${group.id}">
                  <h2><span class="theme-group-icon" aria-hidden="true">${group.icon}</span>${escapeHtml(group.label)}</h2>
                  <div class="theme-options">
                    ${group.themes
                      .map(
                        (theme) =>
                          `<button type="button" class="theme-option" data-theme="${escapeHtml(theme)}" aria-pressed="false">
                            <span class="theme-name">${escapeHtml(formatThemeLabel(theme))}</span>
                            <span class="theme-count">0</span>
                          </button>`,
                      )
                      .join('')}
                  </div>
                </section>`,
            ).join('')}
          </div>
        </section>

        <aside class="selector-side" aria-label="Selected set">
          <section class="selector-card selector-summary">
            <div class="selector-count">
              <strong id="selector-count">0</strong>
              <span>puzzles in set</span>
            </div>
            <p id="selector-selected-summary" class="selector-selected-summary"></p>
            <p id="selector-empty" class="selector-empty" hidden>0 puzzles — change filters</p>
            <button type="button" id="start-selected-set" class="primary-button">Start selected set</button>
            <div class="selector-set-form">
              <input id="custom-set-name" type="text" maxlength="40" placeholder="Set name" aria-label="Custom set name" />
              <button type="button" id="save-custom-set" class="secondary-button">Save set</button>
            </div>
            <p id="custom-set-message" class="selector-message" role="status"></p>
            <h3>Custom sets</h3>
            <div id="custom-sets" class="custom-set-list"></div>
          </section>
        </aside>
      </main>
    </div>
  `;

  const themeSearch = root.querySelector<HTMLInputElement>('#theme-search')!;
  const goalSelect = root.querySelector<HTMLSelectElement>('#selector-goal')!;
  const ratingMin = root.querySelector<HTMLInputElement>('#rating-min')!;
  const ratingMax = root.querySelector<HTMLInputElement>('#rating-max')!;
  const excludeCompleted = root.querySelector<HTMLInputElement>('#exclude-completed')!;
  const countEl = root.querySelector<HTMLElement>('#selector-count')!;
  const selectedSummary = root.querySelector<HTMLElement>('#selector-selected-summary')!;
  const emptyEl = root.querySelector<HTMLElement>('#selector-empty')!;
  const startButton = root.querySelector<HTMLButtonElement>('#start-selected-set')!;
  const setNameInput = root.querySelector<HTMLInputElement>('#custom-set-name')!;
  const setMessageEl = root.querySelector<HTMLElement>('#custom-set-message')!;
  const customSetsEl = root.querySelector<HTMLElement>('#custom-sets')!;
  const themeGroupsEl = root.querySelector<HTMLElement>('#theme-groups')!;
  const modeButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-theme-mode]')];
  const pieceButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-piece-bucket]')];

  for (const button of root.querySelectorAll<HTMLButtonElement>('.theme-option')) {
    const theme = button.dataset.theme!;
    themeButtons.set(theme, [...(themeButtons.get(theme) ?? []), button]);
  }

  let currentCounts = new Map<string, number>();
  let currentResult: typeof puzzles = [];

  function syncControls(): void {
    goalSelect.value = filters.goal;
    ratingMin.value = String(filters.ratingMin);
    ratingMax.value = String(filters.ratingMax);
    excludeCompleted.checked = filters.excludeCompleted;
    for (const button of modeButtons) {
      const active = button.dataset.themeMode === filters.themeMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    for (const button of pieceButtons) {
      const active = Boolean(
        filters.pieceCountBuckets?.includes(button.dataset.pieceBucket as PieceCountBucket),
      );
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    themeSearch.value = search;
  }

  function basePool() {
    return filterPuzzles(
      puzzles,
      { ...filters, themes: [], themeMode: 'or' },
      options.completedIds,
    );
  }

  function pruneAndSelection(): void {
    if (filters.themeMode !== 'and') return;
    let base = basePool();
    while (
      filters.themes.length > 0 &&
      !base.some((puzzle) => filters.themes.every((theme) => puzzle.themes.includes(theme)))
    ) {
      filters.themes = filters.themes.slice(0, -1);
    }
  }

  function computeState(): void {
    pruneAndSelection();
    const base = basePool();
    currentCounts = new Map<string, number>();
    if (filters.themeMode === 'or') {
      for (const puzzle of base) {
        for (const theme of new Set(puzzle.themes)) {
          currentCounts.set(theme, (currentCounts.get(theme) ?? 0) + 1);
        }
      }
      currentResult = filters.themes.length
        ? base.filter((puzzle) =>
            filters.themes.some((theme) => puzzle.themes.includes(theme)),
          )
        : base;
    } else {
      const intersection = filters.themes.length
        ? base.filter((puzzle) => filters.themes.every((theme) => puzzle.themes.includes(theme)))
        : base;
      currentResult = intersection;
      const selected = new Set(filters.themes);
      for (const theme of themeList) {
        if (selected.has(theme)) {
          currentCounts.set(theme, intersection.length);
        } else {
          currentCounts.set(
            theme,
            intersection.reduce(
              (count, puzzle) => count + (puzzle.themes.includes(theme) ? 1 : 0),
              0,
            ),
          );
        }
      }
    }
  }

  function updateThemeVisibility(): void {
    const term = search.trim().toLowerCase();
    for (const groupEl of themeGroupsEl.querySelectorAll<HTMLElement>('.theme-group')) {
      let visibleCount = 0;
      for (const button of groupEl.querySelectorAll<HTMLButtonElement>('.theme-option')) {
        const theme = button.dataset.theme ?? '';
        const visible =
          !term ||
          theme.toLowerCase().includes(term) ||
          formatThemeLabel(theme).toLowerCase().includes(term);
        button.classList.toggle('is-hidden', !visible);
        if (visible) visibleCount++;
      }
      groupEl.classList.toggle('is-hidden', visibleCount === 0);
    }
  }

  function renderCustomSets(): void {
    if (customSets.length === 0) {
      customSetsEl.innerHTML = '<p class="selector-hint">No saved sets yet.</p>';
      return;
    }
    customSetsEl.innerHTML = customSets
      .map((set) => {
        const count = filterPuzzles(puzzles, set.filters, options.completedIds).length;
        return `<div class="custom-set-item">
          <div class="custom-set-info">
            <strong>${escapeHtml(set.name)}</strong>
            <small>${count} puzzles · ${escapeHtml(describeFilters(set.filters))}</small>
          </div>
          <div class="custom-set-actions">
            <button type="button" class="secondary-button" data-load-set="${escapeHtml(set.id)}">Load</button>
            <button type="button" class="secondary-button" data-delete-set="${escapeHtml(set.id)}">Delete</button>
          </div>
        </div>`;
      })
      .join('');
  }

  function update(): void {
    computeState();
    for (const [theme, buttons] of themeButtons) {
      const selected = filters.themes.includes(theme);
      const count = currentCounts.get(theme) ?? 0;
      const disabled = filters.themeMode === 'and' && !selected && count === 0;
      for (const button of buttons) {
        button.classList.toggle('is-selected', selected);
        button.classList.toggle('is-disabled', disabled);
        button.setAttribute('aria-pressed', String(selected));
        button.disabled = disabled;
        const countSpan = button.querySelector<HTMLElement>('.theme-count');
        if (countSpan) countSpan.textContent = String(count);
      }
    }
    for (const button of modeButtons) {
      const active = button.dataset.themeMode === filters.themeMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    for (const button of pieceButtons) {
      const active = Boolean(
        filters.pieceCountBuckets?.includes(button.dataset.pieceBucket as PieceCountBucket),
      );
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    countEl.textContent = String(currentResult.length);
    const isEmpty = currentResult.length === 0;
    startButton.disabled = isEmpty;
    emptyEl.hidden = !isEmpty;
    if (filters.themes.length === 0) {
      selectedSummary.textContent = `No themes selected — ${filters.themeMode.toUpperCase()} mode · showing all puzzles matching the other filters.`;
    } else {
      selectedSummary.textContent = `${filters.themeMode.toUpperCase()} · ${filters.themes.join(', ')}`;
    }
    setMessageEl.textContent = message;
    updateThemeVisibility();
  }

  themeSearch.addEventListener('input', () => {
    search = themeSearch.value;
    updateThemeVisibility();
  });

  goalSelect.addEventListener('change', () => {
    filters.goal = goalSelect.value === 'win' || goalSelect.value === 'draw' ? goalSelect.value : 'all';
    update();
  });

  ratingMin.addEventListener('input', () => {
    const value = Number(ratingMin.value);
    if (Number.isFinite(value)) {
      filters.ratingMin = value;
      update();
    }
  });
  ratingMax.addEventListener('input', () => {
    const value = Number(ratingMax.value);
    if (Number.isFinite(value)) {
      filters.ratingMax = value;
      update();
    }
  });

  excludeCompleted.addEventListener('change', () => {
    filters.excludeCompleted = excludeCompleted.checked;
    update();
  });

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      filters.themeMode = button.dataset.themeMode === 'and' ? 'and' : 'or';
      update();
    });
  }

  for (const button of pieceButtons) {
    button.addEventListener('click', () => {
      const bucket = button.dataset.pieceBucket as PieceCountBucket;
      const buckets = new Set(filters.pieceCountBuckets ?? []);
      if (buckets.has(bucket)) buckets.delete(bucket);
      else buckets.add(bucket);
      filters.pieceCountBuckets = PIECE_COUNT_BUCKETS.map((item) => item.id).filter((id) =>
        buckets.has(id),
      );
      update();
    });
  }

  themeGroupsEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : undefined;
    const button = target?.closest<HTMLButtonElement>('.theme-option');
    if (!button || button.disabled) return;
    const theme = button.dataset.theme!;
    if (filters.themes.includes(theme)) {
      filters.themes = filters.themes.filter((item) => item !== theme);
    } else {
      if (filters.themeMode === 'and' && (currentCounts.get(theme) ?? 0) === 0) return;
      filters.themes = [...filters.themes, theme];
    }
    message = '';
    update();
  });

  startButton.addEventListener('click', () => {
    if (currentResult.length === 0) return;
    saveActiveSet(filters);
    const selected = chooseRandomPuzzle(currentResult);
    if (selected) options.onStartPuzzle(selected.id);
  });

  root.querySelector<HTMLButtonElement>('#save-custom-set')!.addEventListener('click', () => {
    const name = setNameInput.value.trim();
    if (!name) {
      message = 'Enter a set name.';
      setMessageEl.textContent = message;
      setNameInput.focus();
      return;
    }
    customSets = [...customSets, createCustomSet(name, filters)];
    persistCustomSets(customSets);
    setNameInput.value = '';
    message = 'Saved set.';
    renderCustomSets();
    update();
  });

  customSetsEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : undefined;
    const loadButton = target?.closest<HTMLButtonElement>('[data-load-set]');
    if (loadButton) {
      const set = customSets.find((item) => item.id === loadButton.dataset.loadSet);
      if (!set) return;
      filters = normalizeFilters(set.filters);
      search = '';
      message = `Loaded set: ${set.name}`;
      syncControls();
      update();
      return;
    }
    const deleteButton = target?.closest<HTMLButtonElement>('[data-delete-set]');
    if (deleteButton) {
      customSets = customSets.filter((item) => item.id !== deleteButton.dataset.deleteSet);
      persistCustomSets(customSets);
      message = 'Deleted set.';
      renderCustomSets();
      update();
    }
  });

  syncControls();
  renderCustomSets();
  update();
}
