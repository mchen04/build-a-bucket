import { Component, type ComponentChildren } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import type { Catalog } from '../shared/data/loader';
import type { DailyPlan } from '../shared/engine/daily';
import { randomSeed } from '../shared/engine/rng';
import type { Era, Position } from '../shared/engine/types';
import { dailyDay, planForToday, saveDailyDay, type DailyDay } from '../shared/modes';
import { clearRun, loadRun, saveRun } from '../shared/persistence';
import { createRun, type RunState } from '../shared/run';
import { LazyScreen } from './lazy';
import type { MpEntry } from './modes/LobbyMode';
import { parseInvite } from '../shared/mp/invite';
import type { MpSession } from './mp/session';
import { readMomentsOff, writeMomentsOff } from './prefs';
import { Home } from './screens/Home';

const loadClassicRun = () => import('./modes/ClassicRun').then((module) => module.ClassicRun);
const loadDaily = () => import('./screens/Daily').then((module) => module.Daily);
const loadSalary = () => import('./modes/SalaryMode').then((module) => module.SalaryMode);
const loadSquad = () => import('./modes/SquadMode').then((module) => module.SquadMode);
const loadLobby = () => import('./modes/LobbyMode').then((module) => module.LobbyMode);

type Flow = 'classic' | 'daily' | 'squad' | 'salary';

function savedMpEntry(): MpEntry | null {
  try {
    const raw = localStorage.getItem('bab:mp:v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: unknown; code?: unknown; secret?: unknown; name?: unknown };
    if (parsed?.v !== 1) return null;
    if (typeof parsed.code !== 'string' || typeof parsed.secret !== 'string' || typeof parsed.name !== 'string') return null;
    const session: MpSession = { v: 1, code: parsed.code, secret: parsed.secret, name: parsed.name };
    return { kind: 'resume', session };
  } catch {
    return null;
  }
}

class ErrorBoundary extends Component<{ children: ComponentChildren }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div class="screen">
          <div class="body" style={{ justifyContent: 'center' }}>
            <div class="notice bad">Something broke. Your saved run is safe. Reload to continue.</div>
            <button class="btn" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [momentsOff, setMomentsOff] = useState(() => readMomentsOff());
  const [invite, setInvite] = useState<string | null>(() =>
    parseInvite({ pathname: window.location.pathname, search: window.location.search }),
  );
  const [inviteName, setInviteName] = useState('');
  const [mpEntry, setMpEntry] = useState<MpEntry | null>(() => {
    const saved = savedMpEntry();
    if (invite) return saved?.kind === 'resume' && saved.session.code === invite ? saved : null;
    return saved;
  });
  const [mpNotice, setMpNotice] = useState<string | null>(null);

  const [flow, setFlow] = useState<Flow>('classic');
  const [plan] = useState<DailyPlan>(() => planForToday());
  const [daily, setDaily] = useState<DailyDay | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [dailyPlaying, setDailyPlaying] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoadError(null);
    import('../shared/data/loader')
      .then((module) => module.loadCatalog())
      .then((value) => {
        if (alive) setCatalog(value);
      })
      .catch((error: unknown) => {
        if (alive) setLoadError(error instanceof Error ? error.message : 'Could not load player data.');
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  useEffect(() => {
    const outcome = loadRun();
    if (outcome.status === 'ok') setRun(outcome.run);
    if (outcome.status === 'corrupt') {
      clearRun();
      setNotice('Saved run was unreadable. Starting fresh.');
    }
    const today = dailyDay(plan.key);
    setDaily(today);
    if (today.run && !today.done) {
      setFlow('daily');
      setDailyPlaying(true);
    }
  }, [plan.key]);

  const commit = useCallback((next: RunState) => {
    saveRun(next);
    setRun(next);
  }, []);

  const start = (position: Position, era: Era) => {
    setNotice(null);
    setMpNotice(null);
    setFlow('classic');
    commit(createRun(randomSeed(), position, era));
  };

  const toggleMoments = () => {
    const next = !momentsOff;
    setMomentsOff(next);
    writeMomentsOff(next);
  };

  const openDaily = () => {
    const day = daily ?? dailyDay(plan.key);
    setDaily(day);
    setConfirmLeave(false);
    setDailyPlaying(false);
    setFlow('daily');
  };

  const startDaily = () => {
    const day = daily ?? dailyDay(plan.key);
    const next =
      day.run ??
      createRun(plan.seed, plan.pos === 'big' ? 'big' : 'guard', plan.mode === 'all-time' ? 'alltime' : 'current');
    const saved: DailyDay = { ...day, run: next, spins: next.spinIndex };
    saveDailyDay(saved);
    setDaily(saved);
    setConfirmLeave(false);
    setDailyPlaying(true);
    setFlow('daily');
  };

  const commitDaily = (next: RunState) => {
    const day = daily ?? dailyDay(plan.key);
    const saved: DailyDay = { ...day, run: next, spins: next.spinIndex };
    saveDailyDay(saved);
    setDaily(saved);
  };

  const leaveDaily = (forfeit: boolean) => {
    const day = daily ?? dailyDay(plan.key);
    if (forfeit && day.run && !day.done) {
      const saved: DailyDay = { ...day, done: true, forfeit: true, ovr: null, run: null, spins: 0 };
      saveDailyDay(saved);
      setDaily(saved);
    }
    setConfirmLeave(false);
    setDailyPlaying(false);
    setFlow('classic');
  };

  const dailyDone = flow === 'daily' && daily?.run?.screen === 'end' && Boolean(daily.run.season);
  useEffect(() => {
    if (!dailyDone || !daily?.run?.season || daily.done) return;
    const saved: DailyDay = { ...daily, done: true, forfeit: false, ovr: daily.run.season.ovr, run: daily.run };
    saveDailyDay(saved);
    setDaily(saved);
  }, [dailyDone, daily]);

  const loadingCatalogScreen = (
    <div class="screen">
      <div class="body" style={{ justifyContent: 'center' }}>
        {loadError ? (
          <>
            <div class="notice bad">{loadError}</div>
            <button class="btn" onClick={() => setAttempt((value) => value + 1)}>
              Retry
            </button>
          </>
        ) : (
          <p class="muted center">Loading player data…</p>
        )}
      </div>
    </div>
  );

  const dailyStrip = (
    <div class="daily-strip" data-testid="daily-strip">
      <span class="ticker-dot" />
      <span class="tiny">DAILY · {plan.pos.toUpperCase()} · {plan.mode === 'all-time' ? 'ALL-TIME' : 'CURRENT'}</span>
      <span class="top-spacer" />
      <button class="icon-btn wide" onClick={() => setConfirmLeave((value) => !value)}>
        LEAVE
      </button>
    </div>
  );

  const dailyConfirm = confirmLeave ? (
    <div class="notice bad" data-testid="daily-leave">
      Leaving ends today's challenge: no score, and you can't play it again until tomorrow.
      <span class="row" style={{ marginTop: '6px' }}>
        <button class="btn btn-small" data-testid="daily-leave-confirm" onClick={() => leaveDaily(true)}>
          Leave anyway
        </button>
        <button class="btn btn-ghost btn-small" onClick={() => setConfirmLeave(false)}>
          Stay
        </button>
      </span>
    </div>
  ) : null;

  const body = () => {
    if (flow === 'classic' && !run) {
      return (
        <Home
          onStart={start}
          onCreateLobby={(name) => setMpEntry({ kind: 'create', name, code: '' })}
          onJoinLobby={(name, code) => setMpEntry({ kind: 'join', name, code })}
          notice={notice ?? loadError}
          mpNotice={mpNotice}
          onDaily={openDaily}
          onSalary={() => setFlow('salary')}
          onSquad={() => setFlow('squad')}
          dailyLabel={
            plan.sport === 'nfl'
              ? 'Basketball returns tomorrow'
              : `${plan.pos.toUpperCase()} · ${plan.mode === 'all-time' ? 'ALL-TIME' : 'CURRENT'}${daily?.done ? (daily.forfeit ? ' · left today' : ` · ${daily.ovr} OVR`) : ''}`
          }
        />
      );
    }
    if (!catalog) return loadingCatalogScreen;
    if (flow === 'daily') {
      const day = daily ?? dailyDay(plan.key);
      if (!day.run || (day.done && !dailyPlaying)) {
        return (
          <LazyScreen
            load={loadDaily}
            screenProps={{ plan, day, catalog, onPlay: startDaily, onExit: () => setFlow('classic') }}
          />
        );
      }
      return (
        <LazyScreen
          load={loadClassicRun}
          screenProps={{
            run: day.run,
            catalog,
            momentsOff,
            isDaily: true,
            header: (
              <>
                {dailyStrip}
                {dailyConfirm}
              </>
            ),
            onChange: commitDaily,
            onBack: () => setConfirmLeave(true),
            onNewBuild: () => leaveDaily(false),
            onToggleMoments: toggleMoments,
            onMomentsOff: () => setMomentsOff(true),
            onNotice: setNotice,
          }}
        />
      );
    }
    if (flow === 'squad') {
      return <LazyScreen load={loadSquad} screenProps={{ catalog, onExit: () => setFlow('classic') }} />;
    }
    if (flow === 'salary') {
      return <LazyScreen load={loadSalary} screenProps={{ catalog, plan, onExit: () => setFlow('classic') }} />;
    }
    if (!run) return null;
    const clearClassic = () => {
      clearRun();
      setRun(null);
    };
    return (
      <LazyScreen
        load={loadClassicRun}
        screenProps={{
          run,
          catalog,
          momentsOff,
          isDaily: false,
          onChange: commit,
          onBack: clearClassic,
          onNewBuild: clearClassic,
          onToggleMoments: toggleMoments,
          onMomentsOff: () => setMomentsOff(true),
          onNotice: setNotice,
        }}
      />
    );
  };

  return (
    <div class="app">
      <ErrorBoundary>
        {mpEntry ? (
          catalog ? (
            <LazyScreen
              load={loadLobby}
              screenProps={{
                catalog,
                initial: mpEntry,
                onExit: (message: string | null) => {
                  setMpEntry(null);
                  setInvite(null);
                  window.history.replaceState({}, '', '/');
                  if (message) setMpNotice(message);
                },
              }}
            />
          ) : (
            loadingCatalogScreen
          )
        ) : invite ? (
          <div class="screen">
            <div class="top">
              <span class="top-title">Join lobby</span>
            </div>
            <div class="body" style={{ justifyContent: 'center' }}>
              {mpNotice ? <div class="notice bad">{mpNotice}</div> : null}
              <div class="card" style={{ display: 'grid', gap: '8px' }}>
                <div>
                  <div class="tiny muted">Invite</div>
                  <div class="code" data-testid="invite-code">
                    {invite}
                  </div>
                </div>
                <input
                  class="field"
                  data-testid="invite-name"
                  placeholder="Your name"
                  maxLength={16}
                  autocomplete="off"
                  value={inviteName}
                  onInput={(event) => setInviteName((event.target as HTMLInputElement).value)}
                />
                <button
                  class="btn"
                  data-testid="invite-join"
                  disabled={!inviteName.trim()}
                  onClick={() => setMpEntry({ kind: 'join', name: inviteName.trim(), code: invite })}
                >
                  Join lobby
                </button>
                <button
                  class="btn btn-ghost btn-small"
                  onClick={() => {
                    setInvite(null);
                    window.history.replaceState({}, '', '/');
                  }}
                >
                  Back
                </button>
              </div>
            </div>
          </div>
        ) : (
          body()
        )}
      </ErrorBoundary>
    </div>
  );
}
