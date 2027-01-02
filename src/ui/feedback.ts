let toastTimer: ReturnType<typeof setTimeout> | undefined;

export type FeedbackTone = 'neutral' | 'error' | 'success' | 'info';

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
  tone: FeedbackTone = 'neutral',
  durationMs?: number,
): void {
  if (toastTimer !== undefined) {
    clearTimeout(toastTimer);
    toastTimer = undefined;
  }
  const existing = document.querySelector<HTMLDivElement>('#app-toast');
  if (!message || tone === 'neutral' || tone === 'success') {
    existing?.remove();
    return;
  }
  let toast = existing;
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'app-toast';
    document.body.appendChild(toast);
  }
  toast.className = `app-toast is-${tone}`;
  toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  toast.textContent = message;
  if (durationMs !== undefined && durationMs > 0) {
    toastTimer = setTimeout(() => {
      toast?.remove();
      toastTimer = undefined;
    }, durationMs);
  }
}

export function reportError(action: string, error: unknown): void {
  showFeedback(`${action}: ${errorMessage(error)}`, 'error');
}
