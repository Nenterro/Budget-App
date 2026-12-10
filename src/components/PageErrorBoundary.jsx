import React from 'react';
import { isChunkLoadError, reloadForNewVersion } from '../utils/staleChunk';

// Catches a crash inside one page, so the navigation and the rest of the app
// stay usable. Without it any error on any page reached the root boundary and
// replaced the whole app with the crash screen. Layout keys this by path, so
// moving to another page clears the error.
export default class PageErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Page crashed:', error, info?.componentStack);
    // Code from a build that has since been replaced: reloading onto the
    // current one is the cure, as it is for the lazy screens.
    if (isChunkLoadError(error)) reloadForNewVersion();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="glass-panel" style={{ margin: '24px auto', padding: '24px', maxWidth: '420px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <h3 style={{ margin: 0 }}>This page hit a problem</h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '14px' }}>
          The rest of the app still works. Try the page again, or reload the app.
        </p>
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
          <button type="button" className="submit-btn" onClick={() => this.setState({ error: null })}>Try again</button>
          <button type="button" className="submit-btn bg-primary" onClick={() => window.location.reload()}>Reload app</button>
        </div>
        <pre style={{ margin: 0, fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', textAlign: 'left' }}>
          {String(error?.message || error)}
        </pre>
      </div>
    );
  }
}
