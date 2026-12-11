import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateState } from '../../shared/types';

export class AppUpdater {
  private state: UpdateState;
  private onStateChange: (state: UpdateState) => void;
  private onLog?: (msg: string) => void;

  constructor(opts: {
    updateServerUrl: string;
    onStateChange: (state: UpdateState) => void;
    onLog?: (msg: string) => void;
  }) {
    this.onStateChange = opts.onStateChange;
    this.onLog = opts.onLog;
    this.state = {
      status: app.isPackaged ? 'idle' : 'dev',
      currentVersion: app.getVersion(),
      updateServerUrl: opts.updateServerUrl,
      message: app.isPackaged ? '' : '当前为开发模式，打包为 .exe 后自动启用在线更新',
    };

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      this.setState({ status: 'checking', message: '正在检查更新...' });
    });

    autoUpdater.on('update-available', (info) => {
      this.onLog?.(`[Updater] update available: ${info.version}`);
      this.setState({
        status: 'available',
        latestVersion: info.version,
        message: `发现新版本 v${info.version}`,
      });
    });

    autoUpdater.on('update-not-available', (info) => {
      this.setState({
        status: 'not-available',
        latestVersion: info.version,
        message: `当前已是最新版本 (v${this.state.currentVersion})`,
      });
    });

    autoUpdater.on('download-progress', (prog) => {
      this.setState({
        status: 'downloading',
        percent: Math.round(prog.percent),
        message: `正在下载更新 ${Math.round(prog.percent)}%...`,
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      this.onLog?.(`[Updater] update downloaded: ${info.version}`);
      this.setState({
        status: 'downloaded',
        latestVersion: info.version,
        percent: 100,
        message: `v${info.version} 下载完成，可立即重启安装`,
      });
    });

    autoUpdater.on('error', (err) => {
      const msg = err?.message || String(err);
      this.onLog?.(`[Updater] error: ${msg}`);
      this.setState({
        status: 'error',
        message: '检查更新失败，请稍后重试',
      });
    });
  }

  private setState(partial: Partial<UpdateState>): void {
    this.state = { ...this.state, ...partial };
    this.onStateChange(this.state);
  }

  getState(): UpdateState {
    return this.state;
  }

  setServerUrl(url: string): UpdateState {
    const cleaned = url.trim().replace(/\/+$/, '');
    this.setState({ updateServerUrl: cleaned });
    return this.state;
  }

  async checkForUpdates(): Promise<UpdateState> {
    if (!app.isPackaged) {
      this.setState({
        status: 'dev',
        message: '开发模式不执行在线更新，打包 .exe 安装后可用',
      });
      return this.state;
    }

    const url = this.state.updateServerUrl.trim();
    if (url) {
      try {
        autoUpdater.setFeedURL({
          provider: 'generic',
          url: url.endsWith('/') ? url : `${url}/`,
        });
      } catch (err) {
        this.setState({ status: 'error', message: `更新地址格式无效：${String(err)}` });
        return this.state;
      }
    }

    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.onLog?.(`[Updater] check error: ${String(err)}`);
      this.setState({
        status: 'error',
        message: '检查更新失败，请检查网络后重试',
      });
    }
    return this.state;
  }

  async downloadUpdate(): Promise<UpdateState> {
    if (!app.isPackaged) return this.state;
    try {
      this.setState({ status: 'downloading', percent: 0, message: '开始下载更新...' });
      await autoUpdater.downloadUpdate();
    } catch (err) {
      this.onLog?.(`[Updater] download error: ${String(err)}`);
      this.setState({
        status: 'error',
        message: '下载更新失败，请稍后重试',
      });
    }
    return this.state;
  }

  quitAndInstall(): void {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(false, true);
  }
}
