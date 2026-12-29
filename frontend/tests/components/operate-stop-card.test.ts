import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import Operate from '../../src/routes/Operate.svelte';
import { createProjectDocument, deferred, jsonResponse, pathFromInput } from './helpers';

const RUNNING = { running: true, active_project: 'demo' };

function status(estop: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    status: { code: 'OK' },
    version: '0.1.52',
    mode: 'MANUAL',
    uptime_seconds: 1,
    polling_interval_ms: 500,
    providers: [],
    device_count: 0,
    estop: { latched: false, latched_at_epoch_ms: null, uncovered_actuating_functions: 0, ...estop },
    ...extra,
  };
}

/** Operate for a running `demo`; `runtimeStatus` answers GET /v0/runtime/status. */
function renderOperate(
  runtimeStatus: () => Response | Promise<Response>,
  onEstop: () => Response = () => jsonResponse(200, { latched: true, software_safe_state: 'hooks', actions: [] }),
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathFromInput(input);
      if (path === '/api/status') return jsonResponse(200, RUNNING);
      if (path === '/v0/runtime/status') return runtimeStatus();
      if (path === '/v0/estop' && init?.method === 'POST') return onEstop();
      return jsonResponse(200, {});
    }),
  );
  render(Operate, { props: { projectName: 'demo', system: createProjectDocument('demo'), runtimeStatus: RUNNING } });
}

/** The stop card's one row. */
const row = () => screen.getByRole('button', { name: /^SOFTWARE STOP/ }).closest('.estop-row') as HTMLElement;
const info = (label: string) => within(row()).getByRole('button', { name: label });
/** The row's text with the template's line breaks collapsed. */
const rowText = () => (row().textContent ?? '').replace(/\s+/g, ' ');

describe('Operate.svelte — the software stop card is one row (#613)', () => {
  it('while loading: the stop, the state, the short disclaimer, and no heading', async () => {
    const pending = deferred<Response>();
    renderOperate(() => pending.promise);

    expect(await screen.findByTestId('estop-state')).toHaveTextContent('Loading safe state…');
    expect(within(row()).getByRole('button', { name: 'SOFTWARE STOP' })).toBeEnabled();
    expect(within(row()).getByText('Not an emergency stop: use the hardware E-stop')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Software Stop' })).not.toBeInTheDocument();
    pending.resolve(jsonResponse(200, status({ software_safe_state: 'hooks' })));
  });

  it('when the runtime never reports it: says not observed, and names the file behind the ⓘ', async () => {
    renderOperate(() => jsonResponse(500, { error: 'runtime unreachable' }));

    await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Safe state not observed'));
    expect(screen.queryByTestId('safe-state-fix')).not.toBeInTheDocument();
    await fireEvent.click(info('About the software stop'));
    expect(screen.getByTestId('safe-state-fix')).toHaveTextContent('safety.safe_state');
  });

  it.each([
    ['hooks', /Latches actuation, then runs the declared safe-state hooks/],
    ['setpoints', /Latches actuation, then tries to drive the declared safe setpoints/],
    ['zero', /latches actuation, then tries to drive every actuating function to zero/],
  ])('under %s: Stop ready in the row, the rung behind its ⓘ', async (rung, note) => {
    renderOperate(() => jsonResponse(200, status({ software_safe_state: rung })));

    await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    await fireEvent.click(info('About the software stop'));
    expect(within(row()).getByText(note)).toBeInTheDocument();
    expect(within(row()).getByTestId('safe-state-fix')).toBeInTheDocument();
  });

  it('under none: the error is in the row without opening anything', async () => {
    renderOperate(() => jsonResponse(200, status({ software_safe_state: 'none', uncovered_actuating_functions: 3 })));

    const state = await screen.findByText('No safe state declared: latch only');
    expect(state).toHaveClass('field-error');
    expect(within(row()).getByRole('button', { name: 'SOFTWARE STOP (latch only)' })).toBeInTheDocument();
    expect(screen.queryByTestId('estop-coverage')).not.toBeInTheDocument();
  });

  it('under setpoints: does not claim every setpoint drives its output (#816)', async () => {
    renderOperate(() => jsonResponse(200, status({ software_safe_state: 'setpoints' })));

    await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));
    await fireEvent.click(info('About the software stop'));
    expect(rowText()).toContain(
      "tries to drive the declared safe setpoints. An output it does not drive is left as it was. The stop's reply lists those the runtime reports as not driven.",
    );
    expect(rowText()).not.toMatch(/then drives the declared/);
  });

  describe('under mixed (#816)', () => {
    const note =
      /tries to drive each actuating function to its declared safe setpoint, or to zero where none applies \(zero_is_safe\)/;

    it('does not promise that every undriven output is counted or named', async () => {
      renderOperate(() => jsonResponse(200, status({ software_safe_state: 'mixed' })));

      await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));
      await fireEvent.click(info('About the software stop'));
      expect(rowText()).toContain(
        "An output it does not drive is left as it was. The stop's reply lists those the runtime reports as not driven.",
      );
      expect(rowText()).not.toMatch(/counted as not covered/);
    });

    it('with nothing counted as uncovered, the stop reply still names a refused setpoint', async () => {
      // A refused setpoint beside a good one for the same function is not in
      // the uncovered list: the runtime reports it only in the stop's reply.
      renderOperate(
        () => jsonResponse(200, status({ software_safe_state: 'mixed', uncovered_actuating_functions: 0 })),
        () =>
          jsonResponse(200, {
            latched: true,
            software_safe_state: 'mixed',
            actions: [
              { device_handle: 'bread0/dcmt0', function: 'set_pwm', success: true },
              {
                device_handle: 'bread0/dcmt0',
                function: 'set_pwm',
                success: false,
                cause: 'config',
                error: 'setpoint: refused',
              },
            ],
          }),
      );
      await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));
      expect(screen.queryByTestId('estop-coverage')).not.toBeInTheDocument();

      await fireEvent.click(screen.getByRole('button', { name: 'SOFTWARE STOP' }));

      const feedback = await screen.findByTestId('estop-feedback');
      expect(feedback).toHaveTextContent(
        '1 action(s) not driven, nothing sent: bread0/dcmt0/set_pwm: setpoint: refused',
      );
      expect(feedback).toHaveClass('field-error');
    });

    it('reads as a stop that drives outputs, with no latch-only claim', async () => {
      renderOperate(() => jsonResponse(200, status({ software_safe_state: 'mixed' })));

      await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));
      expect(within(row()).getByRole('button', { name: 'SOFTWARE STOP' })).toBeInTheDocument();
      expect(screen.queryByTestId('estop-coverage')).not.toBeInTheDocument();
      await fireEvent.click(info('About the software stop'));
      expect(within(row()).getByText(note)).toBeInTheDocument();
      expect(rowText()).not.toMatch(/latch only|drives nothing|No software safe-state/);
    });

    it('keeps the uncovered-functions chip, naming what the stop leaves', async () => {
      renderOperate(() =>
        jsonResponse(
          200,
          status({
            software_safe_state: 'mixed',
            uncovered_actuating_functions: 1,
            uncovered_functions: ['bread0/dcmt0/motor1_value'],
          }),
        ),
      );

      expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 1 not covered');
      await fireEvent.click(info('About uncovered functions'));
      expect(within(row()).getByTestId('estop-uncovered-names')).toHaveTextContent(
        'Not driven by the stop: bread0/dcmt0/motor1_value',
      );
    });

    it('keeps the chip when the runtime version cannot be read', async () => {
      renderOperate(() =>
        jsonResponse(
          200,
          status({ software_safe_state: 'mixed', uncovered_actuating_functions: 1 }, { version: 'dev-build' }),
        ),
      );

      expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 1 not covered');
    });
  });

  describe('what the uncovered count means, by runtime version (wb#831)', () => {
    const covered = (kind: string, top: Record<string, unknown>) =>
      status(
        { software_safe_state: kind, uncovered_actuating_functions: 2, uncovered_functions: ['a/b/c', 'a/b/d'] },
        top,
      );
    const versions: [string, Record<string, unknown>][] = [
      ['0.10.2', { version: '0.10.2' }],
      ['unparsable', { version: 'dev' }],
      ['four-part', { version: '0.10.2.1' }],
      ['empty', { version: '' }],
      ['absent', { version: undefined }],
    ];

    describe.each(versions)('version %s', (_name, top) => {
      it.each(['hooks', 'setpoints', 'zero'])('keeps the not-covered chip under %s', async (kind) => {
        renderOperate(() => jsonResponse(200, covered(kind, top)));
        expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 2 not covered');
      });

      it('shows no chip under none, where the state already says it drives nothing', async () => {
        renderOperate(() => jsonResponse(200, covered('none', top)));
        await screen.findByText(/No safe state declared/);
        expect(screen.queryByTestId('estop-coverage')).not.toBeInTheDocument();
      });
    });

    it("reads an older runtime's count as functions without a safe setpoint, under none", async () => {
      renderOperate(() => jsonResponse(200, covered('none', { version: '0.1.44' })));
      expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 2 without a safe setpoint');
    });

    it("hides an older runtime's count under hooks, where it overstates", async () => {
      renderOperate(() => jsonResponse(200, covered('hooks', { version: '0.1.44' })));
      await screen.findByText(/Stop ready/);
      expect(screen.queryByTestId('estop-coverage')).not.toBeInTheDocument();
    });
  });

  describe('under a kind this workbench does not know (#816)', () => {
    const unknown = (extra: Record<string, unknown> = {}, top: Record<string, unknown> = {}) =>
      status({ software_safe_state: 'emergency_rack_v2', ...extra }, top);

    it('says plainly it is not recognised, names the value, and makes no none claim', async () => {
      renderOperate(() => jsonResponse(200, unknown()));

      const state = await screen.findByText('⚠ Safe-state kind not recognised');
      expect(state).toHaveClass('field-error');
      expect(state).toHaveAttribute('data-testid', 'estop-state');
      expect(within(row()).getByRole('button', { name: 'SOFTWARE STOP' })).toBeInTheDocument();
      await fireEvent.click(info('About the software stop'));
      expect(rowText()).toContain('emergency_rack_v2');
      expect(rowText()).toMatch(/does not recognise/);
      expect(rowText()).toMatch(/update the workbench/);
      expect(rowText()).not.toMatch(/latch only|drives nothing|No software safe-state/);
    });

    it('keeps the uncovered-functions chip, whatever the runtime version reads as', async () => {
      renderOperate(() => jsonResponse(200, unknown({ uncovered_actuating_functions: 2 }, { version: 'dev-build' })));

      expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 2 not covered');
    });

    it('after a stop, the feedback names the value and not none', async () => {
      renderOperate(
        () => jsonResponse(200, unknown()),
        () =>
          jsonResponse(200, {
            latched: true,
            software_safe_state: 'emergency_rack_v2',
            actions: [{ device_handle: 'd/x', function: 'f', success: true }],
          }),
      );
      await screen.findByText('⚠ Safe-state kind not recognised');

      await fireEvent.click(screen.getByRole('button', { name: 'SOFTWARE STOP' }));

      const feedback = await screen.findByTestId('estop-feedback');
      expect(feedback).toHaveTextContent('emergency_rack_v2');
      expect(feedback).not.toHaveTextContent('(none)');
    });
  });

  it('names uncovered functions in a chip, with the count as the software stop, not the e-stop', async () => {
    renderOperate(() => jsonResponse(200, status({ software_safe_state: 'hooks', uncovered_actuating_functions: 2 })));

    expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 2 not covered');
    await fireEvent.click(info('About uncovered functions'));
    expect(
      within(row()).getByText(
        '2 actuating function(s) the software stop will not drive: a software stop leaves those outputs as they were.',
      ),
    ).toBeInTheDocument();
    expect(row().textContent).not.toMatch(/e-stop/);
    expect(screen.queryByTestId('estop-uncovered-names')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fault-uncovered-names')).not.toBeInTheDocument();
  });

  it('names each function the stop leaves behind its ⓘ, and the fault chip beside it (anolis 0.9.0)', async () => {
    renderOperate(() =>
      jsonResponse(
        200,
        status(
          {
            software_safe_state: 'hooks',
            uncovered_actuating_functions: 2,
            uncovered_functions: ['bread0/dcmt0/motor1_value', 'bread0/dcmt1/motor2_value'],
          },
          { fault_uncovered_functions: ['bread0/dcmt0/motor1_value'] },
        ),
      ),
    );

    expect(await screen.findByTestId('estop-coverage')).toHaveTextContent('⚠ 2 not covered');
    expect(screen.queryByTestId('estop-uncovered-names')).not.toBeInTheDocument();
    await fireEvent.click(info('About uncovered functions'));
    expect(within(row()).getByTestId('estop-uncovered-names')).toHaveTextContent(
      'Not driven by the stop: bread0/dcmt0/motor1_value, bread0/dcmt1/motor2_value',
    );
    expect(within(row()).queryByTestId('fault-uncovered-names')).not.toBeInTheDocument();
    expect(within(row()).getByTestId('fault-coverage')).toHaveTextContent('⚠ 1 not covered by FAULT');
    await fireEvent.click(info('About functions a fault leaves'));
    expect(within(row()).getByTestId('fault-uncovered-names')).toHaveTextContent(
      'Not driven by a fault in AUTO: bread0/dcmt0/motor1_value',
    );
  });

  it('shows what a fault in AUTO leaves in its own chip, with the stop covering everything (anolis 0.9.0)', async () => {
    renderOperate(() =>
      jsonResponse(
        200,
        status(
          { software_safe_state: 'hooks', uncovered_actuating_functions: 0, uncovered_functions: [] },
          { fault_uncovered_functions: ['bread0/dcmt1/motor1_value', 'bread0/dcmt1/motor2_value'] },
        ),
      ),
    );

    expect(await screen.findByTestId('fault-coverage')).toHaveTextContent('⚠ 2 not covered by FAULT');
    expect(screen.queryByTestId('estop-coverage')).not.toBeInTheDocument();
    await fireEvent.click(info('About functions a fault leaves'));
    expect(
      within(row()).getByText(
        /2 actuating function\(s\) no AUTO → FAULT hook drives: a fault in AUTO leaves those outputs as they were\./,
      ),
    ).toBeInTheDocument();
    expect(within(row()).getByTestId('fault-uncovered-names')).toHaveTextContent(
      'Not driven by a fault in AUTO: bread0/dcmt1/motor1_value, bread0/dcmt1/motor2_value',
    );
  });

  it('latched: the same row turns red, keeps the stop, and offers the clear', async () => {
    renderOperate(() =>
      jsonResponse(200, status({ software_safe_state: 'hooks', latched: true, latched_at_epoch_ms: 1_700_000_000_000 })),
    );

    const state = await screen.findByText(/^SAFE-STATE ENGAGED at /);
    expect(row()).toHaveClass('estop-row-latched');
    expect(row()).toContainElement(state);
    expect(within(row()).getByRole('button', { name: 'SOFTWARE STOP' })).toBeEnabled();
    expect(within(row()).getByRole('button', { name: 'Clear latch…' })).toBeInTheDocument();
  });

  it("shows a failed press's feedback in the row", async () => {
    renderOperate(
      () => jsonResponse(200, status({ software_safe_state: 'hooks' })),
      () => jsonResponse(503, { status: { code: 'UNAVAILABLE', message: 'Runtime is not running' } }),
    );
    await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));

    // The button reads otherwise while the press is in flight, so find the row first.
    const stopRow = row();
    await fireEvent.click(within(stopRow).getByRole('button', { name: 'SOFTWARE STOP' }));

    expect(await within(stopRow).findByTestId('estop-feedback')).toHaveClass('field-error');
  });

  it('shows the startup safe state in the row only when it was not achieved', async () => {
    const startup = (achieved: boolean) => ({
      startup_safe_state: {
        on_startup: 'safe_state',
        ran: true,
        software_safe_state: 'hooks',
        safe_state_achieved: achieved,
        failed_actions: achieved ? [] : [{ device_handle: 'p0/heater', function: 'set_power', success: false, error: 'timeout' }],
      },
    });
    renderOperate(() => jsonResponse(200, status({ software_safe_state: 'hooks' }, startup(false))));

    expect(await screen.findByTestId('estop-startup')).toHaveTextContent('⚠ At startup, safe state not achieved');
    expect(screen.getByTestId('startup-safe-state')).toHaveTextContent('1 call(s) failed.');
    // startup_safe_state records one past event, reported until the runtime
    // restarts: the chip follows current conditions, and the warning beside
    // it carries the startup failure (wb#692).
    expect(screen.getByTestId('estop-state').textContent?.trim()).toBe('Stop ready');
  });

  it('keeps an achieved startup safe state out of the row, in Runtime Status', async () => {
    renderOperate(() =>
      jsonResponse(
        200,
        status(
          { software_safe_state: 'hooks' },
          {
            startup_safe_state: {
              on_startup: 'safe_state',
              ran: true,
              software_safe_state: 'hooks',
              safe_state_achieved: true,
              failed_actions: [],
            },
          },
        ),
      ),
    );

    expect(await screen.findByTestId('startup-safe-state')).toHaveTextContent(/every call it issued was accepted/);
    expect(row()).not.toContainElement(screen.getByTestId('startup-safe-state'));
    expect(screen.queryByTestId('estop-startup')).not.toBeInTheDocument();
  });

  it('opens a detail from the keyboard and closes it with Escape', async () => {
    renderOperate(() => jsonResponse(200, status({ software_safe_state: 'hooks' })));
    await waitFor(() => expect(screen.getByTestId('estop-state')).toHaveTextContent('Stop ready'));
    const toggle = info('Why this is not an emergency stop');

    // A native button: in the tab order, and a browser activates it with
    // Enter or Space by dispatching click. jsdom does not synthesize that
    // click from a key press, so the test dispatches it.
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle).toHaveAttribute('type', 'button');
    toggle.focus();
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(panel).toHaveTextContent(/isolate power to the machine/);

    await fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/isolate power to the machine/)).not.toBeInTheDocument();
  });
});
