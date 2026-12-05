import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import type { Catalog } from '../../shared/data/loader';
import { loadMomentBank, type MomentBank } from '../../shared/data/moments';
import {
  chooseMoment,
  finalizeDraft,
  passStop,
  startSeason,
  type SeasonDraft,
} from '../../shared/engine/season';
import type { MomentCard } from '../../shared/engine/types';
import type { RunState } from '../../shared/run';
import { pickMoment } from '../momentFlow';
import { recentMoments, rememberMoment, writeMomentsOff } from '../prefs';
import { Builder } from '../screens/Builder';
import { End } from '../screens/End';
import { Playoffs } from '../screens/Playoffs';
import { Season } from '../screens/Season';
import { TeamSpin } from '../screens/TeamSpin';

export interface ClassicRunProps {
  run: RunState;
  catalog: Catalog;
  momentsOff: boolean;
  isDaily: boolean;
  header?: ComponentChildren;
  onChange: (next: RunState) => void;
  onBack: () => void;
  onNewBuild: () => void;
  onToggleMoments: () => void;
  onMomentsOff: () => void;
  onNotice: (message: string) => void;
}

export function ClassicRun(props: ClassicRunProps) {
  const bank = useRef<MomentBank | null>(null);
  const { run: active, catalog, onChange: update } = props;

  const advanceDraft = (start: SeasonDraft, source: RunState): { draft: SeasonDraft; card: MomentCard | null } => {
    let draft = start;
    for (let guard = 0; draft.phase === 'moment' && guard < 8; guard++) {
      const stop = draft.stops[draft.stopIndex] as number;
      const card = pickMoment({
        bank: bank.current ?? { templates: [], skipped: [] },
        catalog,
        draft,
        seed: source.seed,
        stop,
        recent: recentMoments(),
        playerName: 'YOU',
      });
      if (card) {
        rememberMoment(card.id);
        return { draft, card };
      }
      draft = passStop(draft, Math.random);
    }
    return { draft, card: null };
  };

  const stagedRun = (draft: SeasonDraft, source: RunState): RunState => {
    const { draft: next, card } = advanceDraft(draft, source);
    if (next.phase === 'done') {
      const season = finalizeDraft(next, { playerName: 'YOU', rng: Math.random, displayRng: Math.random });
      return { ...source, draft: null, moment: null, season };
    }
    return { ...source, draft: next, moment: card, season: null };
  };

  const simulateNow = async () => {
    if (!active.team) return;
    const team = active.team;
    const build = { position: active.position, era: active.era, picks: active.picks };
    const withoutMoments = () => {
      writeMomentsOff(true);
      props.onMomentsOff();
      update({
        ...active,
        draft: null,
        moment: null,
        season: finalizeDraft(startSeason({ build, team, seed: active.seed, rng: Math.random, moments: false }), {
          playerName: 'YOU',
          rng: Math.random,
          displayRng: Math.random,
        }),
        screen: 'season',
      });
    };
    if (props.momentsOff) {
      withoutMoments();
      return;
    }
    try {
      if (!bank.current) bank.current = await loadMomentBank(active.position);
    } catch {
      bank.current = null;
      props.onNotice('Season moments could not load. Playing without them.');
      withoutMoments();
      return;
    }
    const draft = startSeason({ build, team, seed: active.seed, rng: Math.random, moments: true });
    update({ ...stagedRun(draft, active), screen: 'season' });
  };

  if (active.screen === 'builder') {
    return <Builder run={active} catalog={catalog} onChange={update} onBack={props.onBack} header={props.header} />;
  }
  if (active.screen === 'team') {
    return (
      <TeamSpin
        run={active}
        catalog={catalog}
        onChange={update}
        onSimulate={() => void simulateNow()}
        onBack={props.onBack}
        header={props.header}
      />
    );
  }
  if (active.screen === 'season' && (active.season || active.draft)) {
    return (
      <Season
        run={active}
        moment={active.moment}
        momentsOff={props.momentsOff}
        onChoose={(optionId) => {
          if (!active.draft || !active.moment) return;
          const option = active.moment.options.find((entry) => entry.id === optionId);
          if (!option) return;
          const next = chooseMoment(active.draft, { momentId: active.moment.id, optionId, effect: option.effect }, Math.random);
          update({ ...stagedRun(next, active), screen: 'season' });
        }}
        onToggleMoments={props.onToggleMoments}
        onAdvance={() => update({ ...active, screen: (active.season?.seed ?? 15) <= 10 ? 'playoffs' : 'end' })}
      />
    );
  }
  if (active.screen === 'playoffs' && active.season) {
    return <Playoffs season={active.season} onAdvance={() => update({ ...active, screen: 'end' })} />;
  }
  if (active.screen === 'end' && active.season) {
    return <End run={active} onNewBuild={props.onNewBuild} />;
  }
  return null;
}
