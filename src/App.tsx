import { useEffect, useState } from 'react';
import type { AugmentOverlayState, ChampionDetailData, ChampSelectState } from '../shared/types';
import { AugmentOverlay } from './components/AugmentOverlay';
import { ChampClientOverlay } from './components/ChampClientOverlay';
import { ChampSelectWindow } from './components/ChampSelectWindow';
import { GuideDrawer } from './components/GuideDrawer';

function OverlayApp() {
  const [overlay, setOverlay] = useState<AugmentOverlayState | null>(null);

  useEffect(() => {
    void window.lolHelper.getOverlayState().then(setOverlay);
    return window.lolHelper.onOverlayUpdate(setOverlay);
  }, []);

  return <div className="overlay-root">{overlay && <AugmentOverlay state={overlay} />}</div>;
}

function GuideWindowApp() {
  const [detail, setDetail] = useState<ChampionDetailData | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const offGuide = window.lolHelper.onGuideToggle(({ open: isOpen, detail: d }) => {
      setOpen(isOpen);
      if (d) setDetail(d);
    });
    return () => offGuide();
  }, []);

  return (
    <GuideDrawer
      open={open}
      detail={detail}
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
