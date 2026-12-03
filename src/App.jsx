import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './pages/HomePage.jsx';

// Load the explorer only when visited. React.lazy handles page loading, and
// GraphView separately imports Cytoscape when it has data to display.
const GraphPage = lazy(() => import('./pages/GraphPage.jsx'));

export default function App() {
  return (
    <Suspense fallback={<main className="page-loading" role="status">Loading explorer…</main>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/graph" element={<GraphPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
