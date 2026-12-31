import os
import re
from pathlib import Path
from PIL import Image

ROOT = Path.cwd()
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
MANIFEST = ROOT / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
BUILD_GRADLE = ROOT / "android" / "app" / "build.gradle"

ICON_ANY = ROOT / "icons" / "icon-512.png"
ICON_MASKABLE = ROOT / "icons" / "icon-maskable-512.png"

# 1. Generate crisp launcher & adaptive foreground icons from our custom PNGs
legacy_sizes = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}
fg_sizes = {
    "mipmap-mdpi": 108,
    "mipmap-hdpi": 162,
    "mipmap-xhdpi": 216,
    "mipmap-xxhdpi": 324,
    "mipmap-xxxhdpi": 432,
}

with Image.open(ICON_ANY).convert("RGBA") as img_any, Image.open(ICON_MASKABLE).convert("RGBA") as img_mask:
    for folder, px in legacy_sizes.items():
        d = ANDROID_RES / folder
        d.mkdir(parents=True, exist_ok=True)
        resized = img_any.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(d / "ic_launcher.png", "PNG")
        resized.save(d / "ic_launcher_round.png", "PNG")

    for folder, px in fg_sizes.items():
        d = ANDROID_RES / folder
        d.mkdir(parents=True, exist_ok=True)
        resized_fg = img_mask.resize((px, px), Image.Resampling.LANCZOS)
        resized_fg.save(d / "ic_launcher_foreground.png", "PNG")

# Adaptive icon background color & XML
values_dir = ANDROID_RES / "values"
values_dir.mkdir(parents=True, exist_ok=True)
(values_dir / "ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<resources>\n'
    '    <color name="ic_launcher_background">#0d0f14</color>\n'
    '</resources>\n',
    encoding="utf-8",
)

anydpi_dir = ANDROID_RES / "mipmap-anydpi-v26"
anydpi_dir.mkdir(parents=True, exist_ok=True)
adaptive_xml = (
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '    <background android:drawable="@color/ic_launcher_background"/>\n'
    '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
    '</adaptive-icon>\n'
)
(anydpi_dir / "ic_launcher.xml").write_text(adaptive_xml, encoding="utf-8")
(anydpi_dir / "ic_launcher_round.xml").write_text(adaptive_xml, encoding="utf-8")

# 2. Dark cinema status bar & navigation bar colors
styles_path = values_dir / "styles.xml"
if styles_path.exists():
    styles_text = styles_path.read_text(encoding="utf-8")
    if "android:statusBarColor" not in styles_text:
        styles_text = styles_text.replace(
            '<item name="windowNoTitle">true</item>',
            '<item name="windowNoTitle">true</item>\n'
            '        <item name="android:statusBarColor">#0d0f14</item>\n'
            '        <item name="android:navigationBarColor">#0d0f14</item>\n'
            '        <item name="android:windowLightStatusBar">false</item>',
        )
        styles_path.write_text(styles_text, encoding="utf-8")

# 3. Allow cleartext image links (http:// posters) in AndroidManifest.xml
if MANIFEST.exists():
    m_text = MANIFEST.read_text(encoding="utf-8")
    if "android:usesCleartextTraffic" not in m_text:
        m_text = m_text.replace(
            "<application",
            '<application\n        android:usesCleartextTraffic="true"',
            1,
        )
        MANIFEST.write_text(m_text, encoding="utf-8")

# 4. Sync versionName/versionCode from env if provided
version_name = os.environ.get("APP_VERSION", "1.0.0").lstrip("v")
version_code = os.environ.get("APP_VERSION_CODE", "1")
if BUILD_GRADLE.exists():
    g_text = BUILD_GRADLE.read_text(encoding="utf-8")
    g_text = re.sub(r'versionCode\s+\d+', f'versionCode {version_code}', g_text, count=1)
    g_text = re.sub(r'versionName\s+"[^"]+"', f'versionName "{version_name}"', g_text, count=1)
    BUILD_GRADLE.write_text(g_text, encoding="utf-8")

print(f"Configured Android project (v{version_name}, code {version_code}) with custom icons & dark status bar.")
