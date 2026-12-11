import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const configPath = path.resolve('deploy.local.json');
if (!fs.existsSync(configPath)) {
  console.error(
    'Missing deploy.local.json. Copy deploy.example.json to deploy.local.json and fill in your server info.',
  );
  process.exit(1);
}

const deploy = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
const SERVER_HOST = deploy.serverHost;
const REMOTE_DIR = deploy.remoteDir;
const UPDATE_URL = deploy.updateUrl;
const SSH_KEY = path.join(os.homedir(), '.ssh', 'lolhelper_deploy');

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf-8'));
const version = pkg.version;

// Write temporary electron-builder config overriding publish to private generic server (never touches package.json)
const tmpConfig = path.join(os.tmpdir(), `lolhelper-builder-${Date.now()}.json`);
const builderConfig = {
  ...pkg.build,
  publish: [
    {
      provider: 'generic',
      url: UPDATE_URL,
    },
  ],
};
fs.writeFileSync(tmpConfig, JSON.stringify(builderConfig, null, 2), 'utf-8');

try {
  console.log(`\n[1/2] Building LOL 海克斯大乱斗助手 v${version}...`);
  execSync(`npm run build && npx electron-builder --win --publish never --config "${tmpConfig}"`, {
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/',
      ELECTRON_BUILDER_BINARIES_MIRROR: 'https://npmmirror.com/mirrors/electron-builder-binaries/',
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    },
  });
} finally {
  try {
    fs.unlinkSync(tmpConfig);
  } catch {
    // ignore
  }
}

const exeFile = `release/LOL-Hextech-Helper-Setup-${version}.exe`;
const blockmapFile = `${exeFile}.blockmap`;
const ymlFile = 'release/latest.yml';

for (const f of [exeFile, blockmapFile, ymlFile]) {
  if (!fs.existsSync(f)) {
    throw new Error(`Missing release artifact: ${f}`);
  }
}

console.log(`\n[2/2] Uploading v${version} artifacts to ${SERVER_HOST}:${REMOTE_DIR}/ ...`);
// Upload exe & blockmap first, then latest.yml last so clients never see a half-uploaded release!
execSync(
  `scp -i "${SSH_KEY}" "${exeFile}" "${blockmapFile}" "${SERVER_HOST}:${REMOTE_DIR}/"`,
  { stdio: 'inherit' },
);
execSync(`scp -i "${SSH_KEY}" "${ymlFile}" "${SERVER_HOST}:${REMOTE_DIR}/"`, {
  stdio: 'inherit',
});

console.log(`\n[DONE] v${version} published!`);
console.log(`Download URL: ${UPDATE_URL}LOL-Hextech-Helper-Setup-${version}.exe`);
console.log(`Update feed:  ${UPDATE_URL}latest.yml`);
