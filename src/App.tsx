import { useEffect, useState } from 'react';
import type {
  AugmentOverlayState,
  ChampionDetailData,
  ChampSelectState,
  LoadingOverlayState,
} from '../shared/types';
import { AugmentOverlay } from './components/AugmentOverlay';
import { ChampClientOverlay } from './components/ChampClientOverlay';
import { ChampSelectWindow } from './components/ChampSelectWindow';
import { GuideDrawer } from './components/GuideDrawer';
import { LoadingCardsOverlay } from './components/LoadingCardsOverlay';

function OverlayApp() {
  const [overlay, setOverlay] = useState<AugmentOverlayState | null>(null);
  const [loadingOverlay, setLoadingOverlay] = useState<LoadingOverlayState>({
    visible: false,
    data: null,
  });

  useEffect(() => {
    void window.lolHelper.getOverlayState().then(setOverlay);
    void window.lolHelper.getLoadingOverlayState().then(setLoadingOverlay);
    const offOverlay = window.lolHelper.onOverlayUpdate(setOverlay);
    const offLoading = window.lolHelper.onLoadingOverlayUpdate(setLoadingOverlay);
    return () => {
      offOverlay();
      offLoading();
    };
  }, []);

  return (
    <div className="overlay-root">
      {overlay && <AugmentOverlay state={overlay} />}
      <LoadingCardsOverlay state={loadingOverlay} />
    </div>
  );
}

function GuideWindowApp() {
  const [detail, setDetail] = useState<ChampionDetailData | null>(null);
  const [open, setOpen] = useState(false);
  const [preferredTab, setPreferredTab] = useState<'guide' | 'match' | undefined>(undefined);

  useEffect(() => {
    const offGuide = window.lolHelper.onGuideToggle(({ open: isOpen, detail: d, tab }) => {
      setOpen(isOpen);
      if (d) setDetail(d);
      if (tab) setPreferredTab(tab);
    });
    return () => offGuide();
  }, []);

  return (
    <GuideDrawer
      open={open}
      detail={detail}
      preferredTab={preferredTab}
      standalone
      onClose={() => void window.lolHelper.toggleGuideDrawer(false)}
    />
  );
}

function ChampOverlayWindowApp() {
  const [state, setState] = useState<ChampSelectState | null>(null);

  useEffect(() => {
    void window.lolHelper.getChampSelectState().then(setState);
    return window.lolHelper.onChampSelectUpdate(setState);
  }, []);

  if (!state) return null;
  return <ChampClientOverlay state={state} />;
}

export function App() {
  const mode = new URLSearchParams(window.location.search).get('mode');
  if (mode === 'overlay') {
    return <OverlayApp />;
  }
  if (mode === 'guide') {
    return <GuideWindowApp />;
  }
  if (mode === 'champoverlay') {
    return <ChampOverlayWindowApp />;
  }
  return <ChampSelectWindow />;
}
