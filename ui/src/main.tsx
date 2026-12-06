import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App';
import { I18nProvider } from './i18n';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 24,
            fontFamily: 'system-ui, sans-serif',
            color: 'var(--text-primary, #f8fafc)',
            background: 'var(--bg-canvas, #0b0f17)',
            minHeight: '100vh',
          }}
        >
          <h3 style={{ margin: '0 0 8px', color: 'var(--accent-rose, #fda4af)' }}>Copilot Money UI Error</h3>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              fontSize: 12,
              color: 'var(--text-secondary, #cbd5e1)',
              background: 'var(--bg-card, #111827)',
              border: '1px solid var(--border-subtle, rgba(148,163,184,0.2))',
              padding: 12,
              borderRadius: 8,
            }}
          >
            {this.state.error.message}
            {'\n'}
            {this.state.error.stack}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
