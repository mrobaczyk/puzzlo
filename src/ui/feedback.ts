let lastError = '';

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character] ?? character;
  });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function showFeedback(
  message: string,
  tone: 'neutral' | 'error' | 'success' = 'neutral',
): void {
  lastError = tone === 'error' ? message : '';
  const existing = document.querySelector<HTMLDivElement>('#error-toast');
  if (!lastError) {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.textContent = lastError;
    return;
  }
  const toast = document.createElement('div');
  toast.id = 'error-toast';
  toast.className = 'error-toast';
  toast.setAttribute('role', 'alert');
  toast.textContent = lastError;
  document.body.appendChild(toast);
}

export function reportError(action: string, error: unknown): void {
  showFeedback(`${action}: ${errorMessage(error)}`, 'error');
}
