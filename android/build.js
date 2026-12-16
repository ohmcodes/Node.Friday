// Build the Android app with the SDK's own tools (no Gradle, nothing downloaded): npm run apk
// Needs the Android SDK (build-tools + a platform) and a JDK; Android Studio brings both.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, 'app'), work = path.join(here, 'build'), out = path.join(here, '..', 'dist', 'Friyay.apk');
const win = process.platform === 'win32', exe = (n) => (win ? `${n}.exe` : n);
const first = (list, what) => { const hit = list.filter(Boolean).find((p) => fs.existsSync(p)); if (!hit) throw new Error(`${what} not found`); return hit; };
const newest = (dir) => fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);

const sdk = first([process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'), path.join(os.homedir(), 'Android', 'Sdk'), path.join(os.homedir(), 'Library', 'Android', 'sdk')], 'Android SDK (set ANDROID_HOME)');
const jdk = first([process.env.JAVA_HOME, 'C:\\Program Files\\Android\\Android Studio\\jbr', '/Applications/Android Studio.app/Contents/jbr/Contents/Home', '/usr/lib/jvm/default-java'], 'JDK (set JAVA_HOME)');
const tools = path.join(sdk, 'build-tools', newest(path.join(sdk, 'build-tools')));
const android = path.join(sdk, 'platforms', first([path.join(sdk, 'platforms', 'android-36')], 'Android platform 36') && 'android-36', 'android.jar');
const java = path.join(jdk, 'bin', exe('java'));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
const files = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && e.name.endsWith(ext)).map((e) => path.join(e.parentPath, e.name));

fs.rmSync(work, { recursive: true, force: true });
for (const d of ['gen', 'classes', 'dex']) fs.mkdirSync(path.join(work, d), { recursive: true });
fs.mkdirSync(path.dirname(out), { recursive: true });
const res = path.join(work, 'res.zip'), unaligned = path.join(work, 'unaligned.apk'), aligned = path.join(work, 'aligned.apk');

run(path.join(tools, exe('aapt2')), ['compile', '--dir', path.join(app, 'res'), '-o', res]);
run(path.join(tools, exe('aapt2')), ['link', '-o', unaligned, '-I', android, '--manifest', path.join(app, 'AndroidManifest.xml'), '--java', path.join(work, 'gen'), res]);
run(path.join(jdk, 'bin', exe('javac')), ['-encoding', 'utf8', '-source', '11', '-target', '11', '-nowarn', '-classpath', android, '-d', path.join(work, 'classes'), ...files(path.join(app, 'src'), '.java'), ...files(path.join(work, 'gen'), '.java')]);
run(java, ['-cp', path.join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--min-api', '26', '--lib', android, '--output', path.join(work, 'dex'), ...files(path.join(work, 'classes'), '.class')]);
run(path.join(jdk, 'bin', exe('jar')), ['uf', unaligned, '-C', path.join(work, 'dex'), 'classes.dex']);
run(path.join(tools, exe('zipalign')), ['-f', '4', unaligned, aligned]);

// Test signing by default. For a release, point these at your own keystore (keep it and its password out of git).
let keystore = process.env.APK_KEYSTORE, pass = process.env.APK_KEYSTORE_PASS;
if (!keystore) {
  keystore = path.join(here, 'debug.keystore'); pass = 'android';
  if (!fs.existsSync(keystore)) run(path.join(jdk, 'bin', exe('keytool')), ['-genkeypair', '-keystore', keystore, '-storepass', pass, '-keypass', pass, '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Android Debug']);
}
process.env.FRIDAY_APK_PASS = pass;
run(java, ['-jar', path.join(tools, 'lib', 'apksigner.jar'), 'sign', '--ks', keystore, '--ks-pass', 'env:FRIDAY_APK_PASS', '--out', out, aligned]);
run(java, ['-jar', path.join(tools, 'lib', 'apksigner.jar'), 'verify', out]);
fs.rmSync(`${out}.idsig`, { force: true });
console.log(`APK: ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)${process.env.APK_KEYSTORE ? '' : ' - debug signed, for testing'}`);
