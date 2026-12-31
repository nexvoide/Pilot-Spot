import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { AppShell } from './AppShell';
import { OverviewPage } from '@/features/overview/OverviewPage';
vi.mock('@/features/market-data/useMarketConnection', () => ({ useMarketConnection: () => 'connected' }));
function open(path = '/') {
  render(<MemoryRouter initialEntries={[path]}><Routes><Route element={<AppShell />}><Route index element={<OverviewPage />} /><Route path="*" element={<h1>Destination page</h1>} /></Route></Routes></MemoryRouter>);
}
describe('Candlelane navigation', () => {
  it('starts with an overview and keeps capital controls out of global navigation', () => {
    open();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A clearer market.');
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).queryByRole('link', { name: /capital/i })).not.toBeInTheDocument();
    for (const name of ['Trading', 'Research', 'Tools']) expect(within(nav).getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false');
    expect(document.title).toBe('Candlelane · Overview');
  });
  it('puts calculators and research in the right dropdowns, with one open at a time', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    expect(screen.getByRole('link', { name: /Average buy Work out/ })).toHaveAttribute('href', '/calculators/average-buy');
    expect(within(screen.getByRole('navigation', { name: 'Primary navigation' })).getByRole('link', { name: /Profit calculator Estimate/ })).toHaveAttribute('href', '/calculators/profit');
    fireEvent.click(screen.getByRole('button', { name: 'Research' }));
    expect(screen.getByRole('button', { name: 'Tools' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: /Whale tracking Follow/ })).toHaveAttribute('href', '/wallet-tracking');
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole('button', { name: 'Research' })).toHaveAttribute('aria-expanded', 'false');
  });
  it('applies the dedicated dark workspace layout only to Alert Monitor', () => {
    open();
    const trading = screen.getByRole('button', { name: 'Trading' });
    fireEvent.click(trading);
    fireEvent.click(screen.getByRole('link', { name: /Alert Monitor Verify WhatsApp delivery/ }));
    const shell = screen.getByRole('main').closest('.app-shell');
    expect(shell).toHaveClass('app-shell-monitor');
    expect(trading).toHaveClass('is-active');
    expect(document.title).toBe('Candlelane · Alert Monitor');
    fireEvent.click(screen.getByRole('link', { name: 'Overview' }));
    expect(shell).not.toHaveClass('app-shell-monitor');
  });
  it('supports keyboard opening, escape focus restoration and closing after navigation', async () => {
    open();
    const button=screen.getByRole('button', { name: 'Trading' });
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByRole('link', { name: /Market analysis Charts/ })).toHaveFocus());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('link', { name: /Spot planner Buying/ }));
    expect(screen.getByRole('heading', { name: 'Destination page' })).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveClass('is-active');
    expect(document.title).toBe('Candlelane · Spot planner');
    expect(document.getElementById('main-content')).toHaveFocus();
  });
});
