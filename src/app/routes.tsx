import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AverageBuyCalculatorPage } from '@/features/calculators/AverageBuyCalculatorPage';
import { ProfitCalculatorPage } from '@/features/calculators/ProfitCalculatorPage';
import { CapitalSetupPage } from '@/features/capital-settings/CapitalSetupPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { NotFoundPage } from '@/features/foundation/NotFoundPage';
import { WalletTrackingPage } from '@/features/wallet-tracking/WalletTrackingPage';
import { CryptoNewsPage } from '@/features/news/CryptoNewsPage';
import { AlertMonitorPage } from '@/features/alert-monitor/AlertMonitorPage';
import { OverviewPage } from '@/features/overview/OverviewPage';
const TechnicalAnalysisPage = lazy(() => import('@/features/technical-analysis/TechnicalAnalysisPage').then((module) => ({ default: module.TechnicalAnalysisPage })));
const CapitalFlowPage = lazy(() => import('@/features/capital-flow/CapitalFlowPage').then((module) => ({ default: module.CapitalFlowPage })));

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<OverviewPage />} />
          <Route path="setup-capital" element={<CapitalSetupPage />} />
          <Route path="coins" element={<DashboardPage />} />
          <Route path="world-economy" element={<Suspense fallback={<p role="status">Opening market map…</p>}><CapitalFlowPage /></Suspense>} />
          <Route path="capital-flow" element={<Suspense fallback={<p role="status">Opening market map…</p>}><CapitalFlowPage /></Suspense>} />
          <Route path="wallet-tracking" element={<WalletTrackingPage />} />
          <Route path="alert-monitor" element={<AlertMonitorPage />} />
          <Route path="news" element={<CryptoNewsPage />} />
          <Route path="technical-analysis" element={<Suspense fallback={<p role="status">Opening technical analysis…</p>}><TechnicalAnalysisPage /></Suspense>} />
          <Route path="analysis" element={<DashboardPage />} />
          <Route path="analysis/:symbol" element={<DashboardPage />} />
          <Route path="calculators/average-buy" element={<AverageBuyCalculatorPage />} />
          <Route path="calculators/profit" element={<ProfitCalculatorPage />} />
          <Route path="settings" element={<CapitalSetupPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
