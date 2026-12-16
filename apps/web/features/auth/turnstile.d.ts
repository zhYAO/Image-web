interface Window {
  turnstile?: {
    remove(widgetId: string): void;
    render(container: HTMLElement, options: {
      callback(token: string): void;
      'error-callback'(code?: string): void;
      'expired-callback'(): void;
      sitekey: string;
      theme: 'auto' | 'light' | 'dark';
      size?: 'normal' | 'flexible' | 'compact';
    }): string;
  };
}
