import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SignalSummary } from './SignalSummary';
import { fundamentalNewsLabel } from './FundamentalsPanel';
import type { TradePlan } from './engine';
import type { Fundamentals } from '../../../shared/fundamentals';
const plan: TradePlan = { status: 'wait', title: 'Wait', explanation: 'Wait for the missing checks.', entry: 99, stop: 97, target: 100, rewardRisk: .5, checks: [{ label: 'Price recovery', passed: true, detail: 'Held the average.' }, { label: 'Enough possible gain', passed: false, detail: 'Gain is too small.' }] };
describe('plain-English decision and source status', () => {
  it('makes a partial setup a Wait and opens fundamental context without calling it a buy', () => {
    const open = vi.fn();
    render(<SignalSummary plan={plan} closedAt={null} newsLabel="Official feed checked" onFundamentals={open} />);
    expect(screen.getByRole('heading', { name: 'Wait — no buy signal' })).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 chart checks/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Fundamental check/ })); expect(open).toHaveBeenCalledOnce();
  });
  it('keeps an approaching-event pause even when all technical checks passed', () => {
    render(<SignalSummary plan={{ ...plan, checks: plan.checks.map((c) => ({ ...c, passed: true })), explanation: 'Reassess after the scheduled release.' }} closedAt={null} newsLabel="Earlier news check" onFundamentals={() => {}} />);
    expect(screen.getByRole('heading', { name: /Wait/ })).toBeInTheDocument();
    expect(screen.getByText('Reassess after the scheduled release.')).toBeInTheDocument();
  });
  it('does not label an old successful feed check as current', () => {
    const data = { coverage: 'project', news: { state: 'checked', lastSuccessAt: 1000 } } as Fundamentals;
    expect(fundamentalNewsLabel(data, 1000 + 30 * 60000)).toBe('Earlier news check');
    expect(fundamentalNewsLabel(data, 2000)).toBe('Official feed checked');
  });
});
