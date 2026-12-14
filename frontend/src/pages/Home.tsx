import { useCallback, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, type PickResponse } from '../api';
import { ErrorBox, Loading } from '../components/Bits';
import { useLoad } from '../hooks';
import { CountdownView } from './CountdownView';
import { PickedView } from './PickedView';
import { PickView } from './PickView';
import { ResultsLoader } from './ResultsPage';

export function Home() {
  const location = useLocation();
  const wantsPick = (location.state as { view?: string } | null)?.view === 'pick';
  const [pickOverride, setPickOverride] = useState(wantsPick);
  const [locked, setLocked] = useState<PickResponse | null>(null);
  const [tooLate, setTooLate] = useState(false);
  const st = useLoad(() => api.state(), []);
  const reload = useCallback(() => void st.reload(), [st.reload]);

  const state = st.data;
  if (!state) {
    if (st.error) return <ErrorBox message={st.error.message} onRetry={reload} />;
    return <Loading />;
  }

  const view = state.defaultView === 'results' && pickOverride ? 'pick' : state.defaultView;

  if (view === 'results') {
    return <ResultsLoader me={state.me} onPickTomorrow={() => setPickOverride(true)} />;
  }
  if (view === 'countdown') {
    return <CountdownView state={state} reload={reload} tooLate={tooLate} />;
  }
  const lockedHere = locked && locked.roundId === state.openRound.id ? locked : null;
  const myPick = state.myPick ?? lockedHere?.number ?? null;
  if (myPick !== null) {
    return <PickedView state={state} number={myPick} streakBonus={lockedHere?.streakBonus} reload={reload} />;
  }
  return (
    <PickView
      state={state}
      reload={reload}
      onTooLate={() => setTooLate(true)}
      onLocked={(r) => {
        setLocked(r);
        reload();
      }}
    />
  );
}
