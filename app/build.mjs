// Build helper for the Battle Arena: Warehouse Wars Android app (used by .github/workflows/android.yml)
//   node build.mjs www     -> copy the game into ./www (offline copy + boot screen) and make icon sources
//   node build.mjs native  -> patch the generated Android project (landscape, full screen, version)
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = dirname(fileURLToPath(import.meta.url));
const pub = join(app, '..', 'public');
const SERVER = 'warehouse-arena.onrender.com';
const APP_ID = JSON.parse(readFileSync(join(app, 'capacitor.config.json'), 'utf8')).appId;

const BOOT_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<title>Battle Arena: Warehouse Wars</title>
<style>
  html,body{margin:0;height:100%;background:#15171a;color:#e9e6df;font-family:system-ui,sans-serif;overflow:hidden}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:16px;box-sizing:border-box}
  h1{margin:0;font-size:34px;letter-spacing:3px;color:#ffc629}
  #msg{font-size:15px;opacity:.85;min-height:20px}
  .spin{width:34px;height:34px;border:4px solid rgba(255,198,41,.25);border-top-color:#ffc629;border-radius:50%;animation:s 1s linear infinite}
  @keyframes s{to{transform:rotate(360deg)}}
  .row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
  button{font:700 15px system-ui,sans-serif;padding:11px 20px;border-radius:6px;border:0;cursor:pointer}
  .y{background:#ffc629;color:#15171a}.g{background:#2b2f36;color:#e9e6df}
  .hide{display:none!important}
</style>
</head>
<body>
<div class="wrap">
  <h1>BATTLE ARENA</h1>\n  <div style="margin-top:-8px;font-size:15px;letter-spacing:4px;opacity:.8">WAREHOUSE WARS</div>
  <div class="spin" id="spin"></div>
  <div id="msg">Connecting to server...</div>
  <div class="row">
    <button class="y hide" id="retry">Try again</button>
    <button class="g" id="offline">Play offline (vs bots)</button>
    <button class="g hide" id="exit">Exit</button>
  </div>
</div>
<script>
// Online: open the live game from the server, so every update on GitHub reaches the app at once.
// Offline (or server unreachable): open the copy of the game packed inside the app.
const SERVER = 'https://warehouse-arena.onrender.com';
const $ = id => document.getElementById(id);
const App = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
let done = false;

function goOnline() { if (done) return; done = true; location.replace(SERVER + '/?app=android'); }
function goOffline() { if (done) return; done = true; location.replace('game.html'); }

function check() {
  $('spin').classList.remove('hide'); $('retry').classList.add('hide');
  if (!navigator.onLine) { $('msg').textContent = 'No internet. Starting offline...'; setTimeout(goOffline, 600); return; }
  $('msg').textContent = 'Connecting to server...';
  const slow = setTimeout(() => { $('msg').textContent = 'Server is waking up, this can take up to a minute...'; }, 4000);
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), 70000);
  fetch(SERVER + '/health?t=' + Date.now(), { mode: 'no-cors', cache: 'no-store', signal: ctl.signal })
    .then(() => { clearTimeout(slow); clearTimeout(stop); goOnline(); })
    .catch(() => {
      clearTimeout(slow); clearTimeout(stop);
      $('spin').classList.add('hide'); $('retry').classList.remove('hide');
      $('msg').textContent = 'Could not reach the server. Try again or play offline.';
    });
}

$('offline').onclick = goOffline;
$('retry').onclick = check;
$('exit').onclick = () => App && App.exitApp();

// Coming back here with the Back button: do not jump straight into the game again.
if (sessionStorage.getItem('wa-booted')) {
  $('spin').classList.add('hide');
  $('msg').textContent = 'Paused';
  $('retry').textContent = 'Play'; $('retry').classList.remove('hide');
  if (App) $('exit').classList.remove('hide');
  if (App) App.addListener('backButton', () => App.exitApp());
} else {
  sessionStorage.setItem('wa-booted', '1');
  check();
}
</script>
</body>
</html>
`;

const MAIN_ACTIVITY = `package __PACKAGE__;

import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

// Full screen (no status or navigation bar) and keep the screen on while playing.
public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    hideBars();
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    if (hasFocus) hideBars();
  }

  @SuppressWarnings("deprecation")
  private void hideBars() {
    getWindow().getDecorView().setSystemUiVisibility(
        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
      | View.SYSTEM_UI_FLAG_FULLSCREEN
      | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
      | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
      | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
      | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
  }
}
`;

async function buildWww() {
  const www = join(app, 'www');
  rmSync(www, { recursive: true, force: true });
  mkdirSync(www, { recursive: true });
  cpSync(pub, www, { recursive: true });
  rmSync(join(www, 'sw.js'), { force: true });          // no service worker inside the app
  rmSync(join(www, 'soldier.glb'), { force: true });    // old model, not used any more
  let game = readFileSync(join(pub, 'index.html'), 'utf8');
  const before = game;
  // Online mode from the offline copy talks to the live server
  game = game.replace("window.WA_SERVER = '';", `window.WA_SERVER = 'wss://${SERVER}/ws';`);
  // Do not register the service worker inside the app
  game = game.replace("if ('serviceWorker' in navigator && location.protocol === 'https:')", 'if (false)');
  if (game === before) throw new Error('public/index.html changed: update app/build.mjs');
  writeFileSync(join(www, 'game.html'), game);
  writeFileSync(join(www, 'index.html'), BOOT_HTML);
  if (!existsSync(join(www, 'three.min.js'))) throw new Error('game files missing');

  // Icon and splash sources for @capacitor/assets
  const sharp = (await import('sharp')).default;
  const out = join(app, 'assets');
  mkdirSync(out, { recursive: true });
  const BG = { r: 21, g: 23, b: 26, alpha: 1 };
  await sharp(join(pub, 'icon-512.png')).resize(1024, 1024).png().toFile(join(out, 'icon-only.png'));
  await sharp(join(pub, 'maskable-512.png')).resize(1024, 1024).png().toFile(join(out, 'icon-foreground.png'));
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: BG } }).png().toFile(join(out, 'icon-background.png'));
  const logo = await sharp(join(pub, 'icon-512.png')).resize(800, 800).png().toBuffer();
  for (const n of ['splash.png', 'splash-dark.png'])
    await sharp({ create: { width: 2732, height: 2732, channels: 4, background: BG } }).composite([{ input: logo, gravity: 'center' }]).png().toFile(join(out, n));
  console.log('www and icons ready');
}

function patchNative() {
  const run = Number(process.env.GITHUB_RUN_NUMBER || 0);
  const manifest = join(app, 'android/app/src/main/AndroidManifest.xml');
  let m = readFileSync(manifest, 'utf8');
  if (!m.includes('screenOrientation')) m = m.replace('android:name=".MainActivity"', 'android:name=".MainActivity"\n            android:screenOrientation="sensorLandscape"');
  writeFileSync(manifest, m);
  const pkgDir = join(app, 'android/app/src/main/java', ...APP_ID.split('.'));
  writeFileSync(join(pkgDir, 'MainActivity.java'), MAIN_ACTIVITY.replace('__PACKAGE__', APP_ID));
  // Version must be higher than the old PWABuilder app (versionCode 1)
  const gradle = join(app, 'android/app/build.gradle');
  let g = readFileSync(gradle, 'utf8');
  g = g.replace(/versionCode \d+/, `versionCode ${100 + run}`).replace(/versionName "[^"]*"/, `versionName "1.0.${run}"`);
  writeFileSync(gradle, g);
  console.log('android project patched, versionCode', 100 + run);
}

const step = process.argv[2];
if (step === 'www') await buildWww();
else if (step === 'native') patchNative();
else { console.error('usage: node build.mjs www|native'); process.exit(1); }
