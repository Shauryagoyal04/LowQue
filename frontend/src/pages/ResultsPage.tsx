import { useNavigate, useParams } from 'react-router-dom';
import { api, type Me } from '../api';
import { BackLink, ErrorBox, Loading } from '../components/Bits';
import { useLoad } from '../hooks';
import { ResultsView } from './ResultsView';

/** Loads latest (or a specific round's) results and renders the Results view. */
export function ResultsLoader({ roundId, me, onPickTomorrow }: { roundId?: string; me?: Me | null; onPickTomorrow: () => void }) {
  const res = useLoad(() => (roundId ? api.results(roundId) : api.latestResults()), [roundId]);
  if (res.data) return <ResultsView results={res.data} me={me} onPickTomorrow={onPickTomorrow} isLatest={!roundId} />;
  if (res.error) {
    const notYet = res.error.status === 404;
    return (
      <div className="screen screen--dark">
        <main className="column">
          {notYet ? (
            <div className="state-box state-box--dark" role="status">
              <p className="state-box__title">{res.error.code === 'not_revealed' ? 'Not revealed yet.' : 'No results yet.'}</p>
              <p className="state-box__detail">Reveal is at 11:11 PM. Patience, loner.</p>
              <button type="button" className="btn btn--lime" onClick={onPickTomorrow}>
                go pick
              </button>
            </div>
          ) : (
            <ErrorBox dark message={res.error.message} onRetry={() => void res.reload()} />
          )}
        </main>
      </div>
    );
  }
  return (
    <div className="screen screen--dark">
      <Loading dark label="counting the lonely ones" />
    </div>
  );
}

export function ResultsPage() {
  const { roundId } = useParams();
  const navigate = useNavigate();
  const state = useLoad(() => api.state(), []);
  return (
    <>
      <div className="floating-back">
        <BackLink dark />
      </div>
      <ResultsLoader roundId={roundId} me={state.data?.me} onPickTomorrow={() => navigate('/', { state: { view: 'pick' } })} />
    </>
  );
}
