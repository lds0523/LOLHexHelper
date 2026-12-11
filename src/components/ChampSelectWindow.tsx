import { useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  CacheStats,
  ChampionDetailData,
  ChampionSummary,
  ChampSelectState,
  GameConnectionStatus,
  HotkeyConfig,
  HotkeyRegistrationStatus,
  UpdateState,
} from '../../shared/types';

function eventToAccelerator(e: React.KeyboardEvent): string | null {
  const key = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');

  let mainKey = '';
  if (/^F([1-9]|1[0-2])$/i.test(key)) {
    mainKey = key.toUpperCase();
  } else if (/^[a-z0-9]$/i.test(key)) {
    mainKey = key.toUpperCase();
  } else if (key === ' ') {
    mainKey = 'Space';
  } else if (
    ['Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'Tab', 'Backspace'].includes(key)
  ) {
    mainKey = key;
  } else if (key === '`') {
    mainKey = '`';
  } else if (key.startsWith('Arrow')) {
    mainKey = key.replace('Arrow', '');
  } else {
    return null;
  }

  return [...mods, mainKey].join('+');
}

function tierLabel(tier?: number): string {
  if (tier === undefined) return '-';
  const map: Record<number, string> = { 0: 'S+', 1: 'S', 2: 'A', 3: 'B', 4: 'C', 5: 'D' };
  return map[tier] ?? '-';
}

function winRateColor(wr?: number): string {
  if (wr === undefined) return '#93a1b5';
  return wr >= 50 ? '#2ee59d' : '#ff6b7a';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type TabKey = 'champselect' | 'lookup' | 'settings';

export function ChampSelectWindow() {
  const [tab, setTab] = useState<TabKey>('champselect');
  const [status, setStatus] = useState<GameConnectionStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [champSelect, setChampSelect] = useState<ChampSelectState | null>(null);
  const [summaries, setSummaries] = useState<ChampionSummary[]>([]);
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupDetail, setLookupDetail] = useState<ChampionDetailData | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [hotkeyStatus, setHotkeyStatus] = useState<HotkeyRegistrationStatus | null>(null);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [recordingKey, setRecordingKey] = useState<keyof HotkeyConfig | null>(null);
  const [busyMsg, setBusyMsg] = useState<string>('');

  const refreshCacheStats = async () => {
    const s = await window.lolHelper.getCacheStats();
    setCacheStats(s);
  };

  useEffect(() => {
    void window.lolHelper.getStatus().then(setStatus);
    void window.lolHelper.getSettings().then(setSettings);
    void window.lolHelper.getHotkeyStatus().then(setHotkeyStatus);
    void window.lolHelper.getUpdateState().then(setUpdateState);
    void window.lolHelper.getChampSelectState().then(setChampSelect);
    void window.lolHelper.getChampionSummaries().then(setSummaries);
    void refreshCacheStats();

    const offStatus = window.lolHelper.onStatusUpdate(setStatus);
    const offUpdate = window.lolHelper.onUpdateState(setUpdateState);
    const offChamp = window.lolHelper.onChampSelectUpdate((next) => {
      setChampSelect(next);
      if (next.active) setTab('champselect');
    });

    return () => {
      offStatus();
      offUpdate();
      offChamp();
    };
  }, []);

  const filteredSummaries = useMemo(() => {
    const q = lookupQuery.trim().toLowerCase();
    if (!q) return summaries.slice(0, 60);
    return summaries
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.key.toLowerCase().includes(q),
      )
      .slice(0, 60);
  }, [summaries, lookupQuery]);

  const handleSelectPreview = async (championId: number) => {
    setBusyMsg('正在加载英雄数据...');
    try {
      await window.lolHelper.selectPreviewChampion(championId);
      await refreshCacheStats();
    } finally {
      setBusyMsg('');
    }
  };

  const handleLookupSelect = async (championId: number) => {
    setBusyMsg('正在加载英雄数据...');
    try {
      const d = await window.lolHelper.getChampionDetail(championId);
      setLookupDetail(d);
      await refreshCacheStats();
    } finally {
      setBusyMsg('');
    }
  };

  const previewDetail = champSelect?.selectedPreview ?? null;

  return (
    <div className="hub-shell">
      <div className="hub-titlebar">
        <div className="hub-brand">
          <span
            className={`status-dot ${
              status?.liveClientConnected || status?.lcuConnected ? 'online' : 'offline'
            }`}
          />
          <span>海克斯大乱斗助手</span>
          <span style={{ fontSize: 11, color: '#93a1b5', fontWeight: 500 }}>
            {status?.patch ? `v${status.patch}` : `v${updateState?.currentVersion ?? '1.0.3'}`}
          </span>
        </div>
        <div className="hub-titlebar-actions">
          <button
            className="btn icon-btn"
            title="最小化到系统托盘"
            onClick={() => void window.lolHelper.minimizeChampWindow()}
          >
            —
          </button>
        </div>
      </div>

      <div className="hub-tabs">
        <button
          className={`hub-tab ${tab === 'champselect' ? 'active' : ''}`}
          onClick={() => setTab('champselect')}
        >
          选人 / 备战席
        </button>
        <button
          className={`hub-tab ${tab === 'lookup' ? 'active' : ''}`}
          onClick={() => setTab('lookup')}
        >
          英雄速查 ({summaries.length})
        </button>
        <button
          className={`hub-tab ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => {
            setTab('settings');
            void refreshCacheStats();
          }}
        >
          缓存与设置
        </button>
      </div>

      <div className="hub-content">
        {tab === 'champselect' && (
          <>
            <div className="section-card">
              <div className="section-title">
                <span>客户端连接状态</span>
                <span style={{ color: status?.lcuNeedsAdmin ? '#ff8e99' : '#93a1b5', fontWeight: 500 }}>
                  {status?.liveClientConnected
                    ? `对局中 · ${status.currentChampionName ?? ''}`
                    : status?.lcuConnected
                      ? '已连接 LOL 客户端'
                      : status?.lcuNeedsAdmin
                        ? '需要管理员权限连接国服客户端'
                        : '等待 LOL 启动'}
                </span>
              </div>
              {status?.lcuNeedsAdmin && (
                <div
                  style={{
                    fontSize: 12,
                    color: '#ffb4bc',
                    background: 'rgba(255, 92, 108, 0.14)',
                    border: '1px solid rgba(255, 92, 108, 0.4)',
                    borderRadius: 7,
                    padding: '7px 9px',
                    lineHeight: 1.5,
                  }}
                >
                  检测到国服 LOL 客户端以管理员权限运行，请以管理员身份运行本助手，即可自动识别选人与备战席并在局内覆盖显示。
                </div>
              )}
            </div>

            {champSelect?.active ? (
              <>
                {champSelect.cardChampions && champSelect.cardChampions.length > 0 && (
                  <div className="section-card">
                    <div className="section-title">
                      <span>🃏 候选英雄卡（按胜率排行）</span>
                      <span style={{ color: '#f4c553' }}>{champSelect.cardChampions.length} 选 1</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {champSelect.cardChampions.map((c, idx) => (
                        <div
                          key={c.championId}
                          className={`champ-row ${
                            previewDetail?.champion.championId === c.championId ? 'selected' : ''
                          }`}
                          style={
                            idx === 0
                              ? {
                                  borderColor: 'rgba(244, 197, 83, 0.75)',
                                  background: 'rgba(244, 197, 83, 0.1)',
                                }
                              : undefined
                          }
                          onClick={() => void handleSelectPreview(c.championId)}
                        >
                          <img className="champ-avatar" src={c.icon} alt={c.name} />
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 13, fontWeight: 800 }}>{c.name}</span>
                              {idx === 0 && (
                                <span className="aug-badge-pill best" style={{ fontSize: 10 }}>
                                  🏆 推荐拿
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11, color: '#93a1b5' }}>
                              OP.GG #{c.opggRank ?? '-'} · 国服胜率{' '}
                              <span style={{ color: winRateColor(c.cnWinRate), fontWeight: 700 }}>
                                {c.cnWinRate ? `${c.cnWinRate}%` : '-'}
                              </span>
                            </div>
                          </div>
                          <span className={`tier-badge tier-${c.opggTier ?? 5}`}>
                            {tierLabel(c.opggTier)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {champSelect.myChampion && (
                  <div className="section-card">
                    <div className="section-title">
                      <span>当前已选英雄</span>
                      {champSelect.isDemo && <span style={{ color: '#0ac8b9' }}>演示数据</span>}
                    </div>
                    <div
                      className={`champ-row ${
                        previewDetail?.champion.championId === champSelect.myChampion.championId
                          ? 'selected'
                          : ''
                      }`}
                      onClick={() => void handleSelectPreview(champSelect.myChampion!.championId)}
                    >
                      <img
                        className="champ-avatar"
                        src={champSelect.myChampion.icon}
                        alt={champSelect.myChampion.name}
                      />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 14, fontWeight: 800 }}>
                          {champSelect.myChampion.name}
                        </div>
                        <div style={{ fontSize: 11, color: '#93a1b5' }}>
                          OP.GG #{champSelect.myChampion.opggRank ?? '-'} · 国服胜率{' '}
                          <span
                            style={{
                              color: winRateColor(champSelect.myChampion.cnWinRate),
                              fontWeight: 700,
                            }}
                          >
                            {champSelect.myChampion.cnWinRate
                              ? `${champSelect.myChampion.cnWinRate}%`
                              : '-'}
                          </span>
                        </div>
                      </div>
                      <span className={`tier-badge tier-${champSelect.myChampion.opggTier ?? 5}`}>
                        {tierLabel(champSelect.myChampion.opggTier)}
                      </span>
                    </div>
                  </div>
                )}

                {champSelect.benchChampions.length > 0 && (
                  <div className="section-card">
                    <div className="section-title">
                      <span>备战席胜率排行（点击预览最强海克斯）</span>
                      <span>{champSelect.benchChampions.length} 英雄</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {champSelect.benchChampions.map((c) => (
                        <div
                          key={c.championId}
                          className={`champ-row ${
                            previewDetail?.champion.championId === c.championId ? 'selected' : ''
                          }`}
                          onClick={() => void handleSelectPreview(c.championId)}
                        >
                          <img className="champ-avatar" src={c.icon} alt={c.name} />
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 13, fontWeight: 700 }}>{c.name}</div>
                            <div style={{ fontSize: 11, color: '#93a1b5' }}>
                              排名 #{c.opggRank ?? '-'} · 国服胜率{' '}
                              <span style={{ color: winRateColor(c.cnWinRate), fontWeight: 700 }}>
                                {c.cnWinRate ? `${c.cnWinRate}%` : '-'}
                              </span>
                            </div>
                          </div>
                          <span className={`tier-badge tier-${c.opggTier ?? 5}`}>
                            {tierLabel(c.opggTier)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {previewDetail && (
                  <div className="section-card">
                    <div className="section-title">
                      <span>{previewDetail.champion.name} · 顶级海克斯 Top 5</span>
                      <button
                        className="btn icon-btn cyan"
                        onClick={() => void window.lolHelper.toggleGuideDrawer(true)}
                      >
                        完整攻略 (F3)
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {previewDetail.augments.slice(0, 5).map((aug) => (
                        <div key={aug.id} className="aug-list-row" title={aug.desc}>
                          {aug.smallIcon && (
                            <img className="aug-icon-sm" src={aug.smallIcon} alt={aug.name} />
                          )}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 700 }}>
                              <span className={`rarity-dot rarity-${aug.rarity}`} />
                              {aug.name}
                            </div>
                            <div style={{ fontSize: 11, color: '#93a1b5' }}>
                              表现 {aug.performance.toFixed(1)} · 选率 {aug.popular.toFixed(1)}%
                            </div>
                          </div>
                          <span className={`tier-badge tier-${aug.tier}`}>
                            {tierLabel(aug.tier)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="section-card" style={{ padding: '14px 16px', gap: 12 }}>
                <div className="section-title" style={{ fontSize: 14 }}>
                  <span>快速使用指南（无边框全屏）</span>
                </div>
                <div style={{ fontSize: 14, color: '#e2e9f3', lineHeight: 1.9 }}>
                  <div>1. 游戏中将显示模式设为「无边框」，助手自动零注入覆盖。</div>
                  <div>2. 进入选英雄界面时，本窗口自动弹出当前英雄与备战席胜率排行。</div>
                  <div>3. 局内弹出海克斯强化时，自动识别并在卡片上方标注 T 级与推荐理由。</div>
                  <div style={{ marginTop: 10, color: '#0ac8b9', fontSize: 13 }}>
                    当前热键：<b>{settings?.hotkeys.scanNow ?? 'F8'}</b> 手动识别 / 关闭 ·{' '}
                    <b>{settings?.hotkeys.toggleGuide ?? 'F9'}</b> 攻略面板（可在设置自定义）
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'lookup' && (
          <>
            <input
              className="search-input"
              placeholder="输入英雄中文名、称号或英文名（如 亚索 / Yasuo）"
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
            />

            {lookupDetail && (
              <div className="section-card">
                <div className="section-title">
                  <span>{lookupDetail.champion.name} · 强势海克斯 Top 6</span>
                  <button className="btn icon-btn" onClick={() => setLookupDetail(null)}>
                    返回列表
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {lookupDetail.augments.slice(0, 6).map((aug) => (
                    <div key={aug.id} className="aug-list-row" title={aug.desc}>
                      {aug.smallIcon && (
                        <img className="aug-icon-sm" src={aug.smallIcon} alt={aug.name} />
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 700 }}>
                          <span className={`rarity-dot rarity-${aug.rarity}`} />
                          {aug.name}
                        </div>
                        <div style={{ fontSize: 11, color: '#93a1b5' }}>
                          同品质 #{aug.rarityRank} · 表现 {aug.performance.toFixed(1)} · 选率{' '}
                          {aug.popular.toFixed(1)}%
                        </div>
                      </div>
                      <span className={`tier-badge tier-${aug.tier}`}>{tierLabel(aug.tier)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="section-card">
              <div className="section-title">
                <span>海克斯大乱斗全英雄梯队</span>
                <span>OP.GG + 国服 101</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {filteredSummaries.map((c) => (
                  <div
                    key={c.championId}
                    className="champ-row"
                    onClick={() => void handleLookupSelect(c.championId)}
                  >
                    <img className="champ-avatar" src={c.icon} alt={c.name} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>
                        {c.name}{' '}
                        <span style={{ fontSize: 11, color: '#93a1b5', fontWeight: 400 }}>
                          {c.title}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: '#93a1b5' }}>
                        排名 #{c.opggRank ?? '-'} · 国服胜率{' '}
                        <span style={{ color: winRateColor(c.cnWinRate), fontWeight: 700 }}>
                          {c.cnWinRate ? `${c.cnWinRate}%` : '-'}
                        </span>
                      </div>
                    </div>
                    <span className={`tier-badge tier-${c.opggTier ?? 5}`}>
                      {tierLabel(c.opggTier)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {tab === 'settings' && (
          <>
            <div className="section-card">
              <div className="section-title">
                <span>全局热键自定义（点击后直接按键录制）</span>
              </div>

              {(
                [
                  ['scanNow', '识别海克斯强化'],
                  ['toggleGuide', '呼出 / 收起局内攻略面板'],
                ] as const
              ).map(([field, label]) => {
                const currentVal = settings?.hotkeys[field] ?? '';
                const ok = hotkeyStatus ? hotkeyStatus[field] : true;
                const isRec = recordingKey === field;
                return (
                  <div
                    key={field}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <span>{label}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          fontSize: 10,
                          color: ok ? '#2ee59d' : '#ff8e99',
                        }}
                      >
                        {ok ? '已生效 ✓' : '冲突 ✗'}
                      </span>
                      <button
                        className={`btn ${isRec ? 'cyan' : ''}`}
                        style={{ minWidth: 96, textAlign: 'center' }}
                        onClick={() => setRecordingKey(isRec ? null : field)}
                        onKeyDown={async (e) => {
                          if (!isRec) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (e.key === 'Escape') {
                            setRecordingKey(null);
                            return;
                          }
                          const acc = eventToAccelerator(e);
                          if (!acc || !settings) return;
                          const nextHotkeys: HotkeyConfig = {
                            ...settings.hotkeys,
                            [field]: acc,
                          };
                          const res = await window.lolHelper.saveHotkeys(nextHotkeys);
                          setSettings({ ...settings, hotkeys: res.hotkeys });
                          setHotkeyStatus(res.status);
                          setRecordingKey(null);
                        }}
                      >
                        {isRec ? '请按键...' : currentVal || '未设置'}
                      </button>
                    </div>
                  </div>
                );
              })}

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                <button
                  className="btn primary"
                  onClick={async () => {
                    if (!settings) return;
                    const res = await window.lolHelper.saveHotkeys({
                      scanNow: 'Alt+1',
                      toggleGuide: 'Alt+2',
                    });
                    setSettings({ ...settings, hotkeys: res.hotkeys });
                    setHotkeyStatus(res.status);
                    setRecordingKey(null);
                  }}
                >
                  一键设为 Alt+1 / Alt+2（推荐）
                </button>
                <button
                  className="btn"
                  onClick={async () => {
                    if (!settings) return;
                    const res = await window.lolHelper.saveHotkeys({
                      scanNow: 'F8',
                      toggleGuide: 'F9',
                    });
                    setSettings({ ...settings, hotkeys: res.hotkeys });
                    setHotkeyStatus(res.status);
                    setRecordingKey(null);
                  }}
                >
                  恢复 F8 / F9
                </button>
              </div>
            </div>

            <div className="section-card">
              <div className="section-title">
                <span>本地分级磁盘缓存管理</span>
                <span style={{ color: '#0ac8b9' }}>
                  {cacheStats ? formatBytes(cacheStats.totalBytes) : '计算中...'}
                </span>
              </div>
              {cacheStats && (
                <div style={{ fontSize: 12, color: '#cfd8e5', lineHeight: 1.7 }}>
                  <div>当前数据版本：Patch {cacheStats.patch}</div>
                  <div>版本静态数据（换版本才更新）：{formatBytes(cacheStats.staticBytes)}</div>
                  <div>排行缓存（OP.GG 1小时 / 国服 6小时）：{formatBytes(cacheStats.rankingBytes)}</div>
                  <div>图标视觉特征库：{formatBytes(cacheStats.iconBytes)}</div>
                  <div style={{ fontSize: 11, color: '#93a1b5', wordBreak: 'break-all' }}>
                    文件数：{cacheStats.fileCount} · 目录：{cacheStats.cacheDir}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                <button
                  className="btn"
                  onClick={async () => {
                    setBusyMsg('正在刷新排行缓存...');
                    const next = await window.lolHelper.clearRankingCache();
                    setCacheStats(next);
                    const fresh = await window.lolHelper.getChampionSummaries(true);
                    setSummaries(fresh);
                    await refreshCacheStats();
                    setBusyMsg('');
                  }}
                >
                  刷新排行缓存
                </button>
                <button
                  className="btn danger"
                  onClick={async () => {
                    setBusyMsg('正在清空全部缓存...');
                    const next = await window.lolHelper.clearAllCache();
                    setCacheStats(next);
                    setBusyMsg('');
                  }}
                >
                  彻底清空全部缓存
                </button>
              </div>
            </div>

            <div className="section-card">
              <div className="section-title">
                <span>软件版本与在线更新</span>
                <span style={{ color: '#0ac8b9' }}>v{updateState?.currentVersion ?? '1.0.0'}</span>
              </div>
              {updateState?.message && (
                <div style={{ fontSize: 12, color: updateState.status === 'error' ? '#ff8e99' : '#cfd8e5' }}>
                  {updateState.message}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="btn cyan"
                  disabled={updateState?.status === 'checking' || updateState?.status === 'downloading'}
                  onClick={() => void window.lolHelper.checkForUpdates()}
                >
                  {updateState?.status === 'checking' ? '检查中...' : '检查更新'}
                </button>
                {updateState?.status === 'available' && (
                  <button
                    className="btn primary"
                    onClick={() => void window.lolHelper.downloadUpdate()}
                  >
                    立即下载 v{updateState.latestVersion}
                  </button>
                )}
                {updateState?.status === 'downloaded' && (
                  <button
                    className="btn primary"
                    onClick={() => void window.lolHelper.quitAndInstall()}
                  >
                    重启并安装 v{updateState.latestVersion}
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {busyMsg && (
          <div style={{ fontSize: 11, color: '#0ac8b9', textAlign: 'center' }}>{busyMsg}</div>
        )}
      </div>
    </div>
  );
}
