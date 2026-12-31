import fs from 'node:fs';
import path from 'node:path';

const resDir = path.join('android', 'app', 'src', 'main', 'res');
const iconMap = {
  'mipmap-mdpi': 'icons/android/ic_launcher-48.png',
  'mipmap-hdpi': 'icons/android/ic_launcher-72.png',
  'mipmap-xhdpi': 'icons/android/ic_launcher-96.png',
  'mipmap-xxhdpi': 'icons/android/ic_launcher-144.png',
  'mipmap-xxxhdpi': 'icons/android/ic_launcher-192.png',
};

for (const [folder, src] of Object.entries(iconMap)) {
  const dstDir = path.join(resDir, folder);
  fs.mkdirSync(dstDir, { recursive: true });
  for (const name of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
    fs.copyFileSync(src, path.join(dstDir, name));
  }
}

fs.rmSync(path.join(resDir, 'mipmap-anydpi-v26'), { recursive: true, force: true });

const colorsXml = path.join(resDir, 'values', 'colors.xml');
if (fs.existsSync(colorsXml)) {
  let xml = fs.readFileSync(colorsXml, 'utf8');
  xml = xml
    .replaceAll('#3F51B5', '#7d6378')
    .replaceAll('#303F9F', '#685266')
    .replaceAll('#FF4081', '#ffd166');
  fs.writeFileSync(colorsXml, xml, 'utf8');
}

// Write permanent release keystore from encrypted env var
const ksB64 = process.env.ANDROID_KEYSTORE_BASE64 || '';
if (!ksB64) {
  throw new Error('Missing ANDROID_KEYSTORE_BASE64 secret');
}
fs.writeFileSync(path.join('android', 'app', 'release.keystore'), Buffer.from(ksB64, 'base64'));

// Patch android/app/build.gradle for v3.0.1 signed release
const gradlePath = path.join('android', 'app', 'build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');

gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 301');
gradle = gradle.replace(/versionName\s+"[^"]+"/, 'versionName "3.0.1"');

if (!gradle.includes('signingConfigs')) {
  const signingBlock = `    signingConfigs {
        release {
            storeFile file("release.keystore")
            storePassword System.getenv("ANDROID_KEYSTORE_PASS")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASS")
        }
    }
    buildTypes {`;
  gradle = gradle.replace('buildTypes {', signingBlock);
}

gradle = gradle.replace(
  /(buildTypes\s*\{\s*release\s*\{)/,
  '$1\n            signingConfig signingConfigs.release'
);

fs.writeFileSync(gradlePath, gradle, 'utf8');
console.log('Configured Android icons, colors, and permanent release signing (v3.0.1).');
