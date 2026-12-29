import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SignalSummary } from './SignalSummary';
import { fundamentalNewsLabel } from './FundamentalsPanel';
import type { TradePlan } from './engine';
import type { Fundamentals } from '../../../shared/fundamentals';

const plan: TradePlan = {
  status: 'watch', side: 'buy', setup: 'Trend Pullback', timeframe: '15m', quality: 58,
  title: 'WATCH · Trend Pullback', explanation: 'Trigger and risk are valid; quality is below the BUY threshold.',
  entry: 100, entryZone: { low: 99, high: 101 }, stop: 97, target: 106, rewardRisk: 1.8,
  tracked: false,
  checks: [{ label: 'Momentum', passed: true, points: 10, maximum: 15, detail: 'RSI is improving.' }],
};

describe('signal summary', () => {
  it('shows strategy, timeframe and quality without turning a WATCH into a BUY', () => {
    render(<SignalSummary plan={plan} closedAt={null} newsLabel="Official feed checked" onFundamentals={() => {}} />);
    expect(screen.getByRole('heading', { name: 'WATCH' })).toBeInTheDocument();
    expect(screen.getByText('TREND PULLBACK · 15M')).toBeInTheDocument();
    expect(screen.getByText(/Setup quality 58\/100/)).toBeInTheDocument();
  });

  it('shows SELL / EXIT and opens fundamental context', () => {
    const open = vi.fn();
    render(<SignalSummary plan={{ ...plan, status: 'sell', side: 'sell', setup: 'Failed Support', title: 'SELL / EXIT · Failed Support' }} closedAt={null} newsLabel="Official feed checked" onFundamentals={open} />);
    expect(screen.getByRole('heading', { name: 'SELL / EXIT' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Fundamental check/ }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('does not treat a stale news label as a technical setup check', () => {
    const data = { coverage: 'project', news: { state: 'checked', lastSuccessAt: 1000 } } as Fundamentals;
    expect(fundamentalNewsLabel(data, 1000 + 30 * 60000)).toBe('Earlier news check');
    expect(fundamentalNewsLabel(data, 2000)).toBe('Official feed checked');
  });
});
