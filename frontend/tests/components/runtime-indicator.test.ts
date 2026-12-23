import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import App from '../../src/App.svelte';
import { jsonResponse, pathFromInput } from './helpers';

function renderWithStatus(status: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = pathFromInput(input);
      if (path === '/api/status') return jsonResponse(200, status);
      if (path === '/api/projects') return jsonResponse(200, []);
      if (path === '/api/templates') return jsonResponse(200, []);
      if (path === '/api/provider-schemas') return jsonResponse(200, { providers: {} });
      return jsonResponse(200, {});
    }),
  );
  history.replaceState({}, '', '/');
  render(App);
}

describe('the header runtime indicator (#559)', () => {
  it('says a runtime is running, not stopped, when no project is tied to it', async () => {
    renderWithStatus({ running: true, active_project: null, external: true });
    await screen.findByText('No projects yet.');
    const indicator = document.querySelector('#runtime-indicator');
    expect(indicator).toHaveTextContent('A runtime is running');
    expect(indicator).toHaveClass('running');
    expect(indicator).not.toHaveClass('stopped');
  });

  it('names the project when one is tied to it', async () => {
    renderWithStatus({ running: true, active_project: 'rig', external: true });
    await screen.findByText('No projects yet.');
    expect(document.querySelector('#runtime-indicator')).toHaveTextContent('Running: rig');
  });
});
