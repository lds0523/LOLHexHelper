# LOL 海克斯大乱斗助手 (LOLHexHelper)

面向英雄联盟 **海克斯大乱斗（ARAM Mayhem）** 的 Windows 无边框全屏透明覆盖助手。零注入、无广告、融合 **OP.GG 全球数据 + 国服 101 数据 + Riot Data Dragon**，支持选人原位覆盖、局内海克斯三选一/四选一自动识别与推荐理由、局内出装加点攻略面板以及自托管在线自动更新。

> 免责声明：本项目为纯只读信息展示工具（仅使用官方本地 LCU / Live Client API 与系统截屏 OCR，不读写游戏内存、不注入 DLL、不做任何自动化操作），与 Riot Games / 腾讯 / OP.GG 无关。

## 核心功能

- **选英雄原位透明浮层（客户端自动跟随）**
  - 自动读取 LCU 选人状态（含中间 2~3 张候选英雄卡 + 顶部 10 格备战席）
  - 备战席头像下方原位显示 **S+/S/A/B/C/D 评级**与**国服胜率**（≥50% 绿 / <50% 红）
  - 自动标出全场（已选 + 候选卡 + 备战席）最高胜率英雄 **`👑 最高`**
  - 锁定英雄后在圆环内直接展示国服大乱斗 **推荐 6 神装图标** 与 **高表现海克斯 Top 3**
- **局内海克斯自动识别覆盖（3 卡 / 4 卡自适应）**
  - 常驻轻量 GDI 微采样（< 4ms，无 `desktopCapturer` 掉帧）+ Windows 原生中文 OCR（零外部模型）
  - 卡片正上方紧贴展示推荐标签、S+/S/A/B/C/D 评级、同品质排名与数据驱动推荐理由
  - 重随单张卡时自动保留未变卡片并仅重扫刷新卡片，选完自动隐藏
- **局内攻略面板 & 自定义全局热键**
  - 局内随时按热键呼出右侧独立攻略窗（国服推荐出装、前 6 级加点、按棱彩/黄金/白银筛选全海克斯榜单）
  - 支持原生 `GetAsyncKeyState` 监听，游戏前台不吞键，热键可在设置页自定义
- **分级本地磁盘缓存**
  - 静态数据按 LOL 版本号缓存（换版本自动清理旧缓存）
  - OP.GG 排行缓存 1 小时、国服 101 缓存 6 小时（SWR 过期秒显 + 后台静默刷新），支持查看体积与一键清理

## 开发与打包

```bash
# 安装依赖
npm install

# 开发模式
npm run dev

# 类型检查与构建
npm run typecheck
npm run build

# 打包 Windows 安装包 (.exe)
npm run dist
```

### 自托管在线更新发版

1. 复制 `deploy.example.json` 为 `deploy.local.json` 并填入你的服务器 SSH 与静态目录 URL（该文件已被 `.gitignore` 忽略，不会提交到仓库）；
2. 修改 `package.json` 中的 `version`；
3. 运行 `npm run release` 自动打包并上传 `Setup.exe`、`.blockmap` 与 `latest.yml`。

## 致谢

数据接口参考了开源项目 [Chengyu-Li/haidou](https://github.com/Chengyu-Li/haidou)。
