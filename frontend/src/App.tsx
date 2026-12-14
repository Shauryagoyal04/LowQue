import { Link, Route, Routes } from 'react-router-dom';
import { Wordmark } from './components/Bits';
import { GlowUpPage } from './pages/GlowUpPage';
import { Home } from './pages/Home';
import { ResultsPage } from './pages/ResultsPage';
import { StatsPage } from './pages/StatsPage';

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/results" element={<ResultsPage />} />
      <Route path="/results/:roundId" element={<ResultsPage />} />
      <Route path="/stats" element={<StatsPage />} />
      <Route path="/glow-up" element={<GlowUpPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function NotFound() {
  return (
    <div className="screen screen--lime">
      <main className="column">
        <header className="topbar">
          <Wordmark />
        </header>
        <div className="state-box">
          <p className="state-box__title">This page is too lonely. Even for us.</p>
          <Link to="/" className="btn btn--pink">
            back to picking
          </Link>
        </div>
      </main>
    </div>
  );
}
