#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"
TARGET_APP="${TARGET_APP:-/Applications/AgentNotch.app}"
if [[ "$TARGET_APP" != /*/AgentNotch.app ]]; then
  echo '请为 TARGET_APP 指定以 /AgentNotch.app 结尾的绝对路径。' >&2
  exit 1
fi
DIST="$ROOT_DIR/node_modules/electron/dist"
RUNTIME="$DIST/Electron.app"
EXPECTED="$(node -p "require('./package.json').devDependencies.electron")"
if [[ ! -f "$ROOT_DIR/node_modules/electron/install.js" ]]; then
  echo '缺少 Electron，请先执行 npm ci --include=dev。' >&2
  exit 1
fi
if [[ ! -x "$RUNTIME/Contents/MacOS/Electron" ]]; then
  node node_modules/electron/install.js
fi
ACTUAL="$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$RUNTIME/Contents/Frameworks/Electron Framework.framework/Resources/Info.plist")"
if [[ "$EXPECTED" != "$ACTUAL" || "$(cat "$DIST/version")" != "$EXPECTED" ]]; then
  echo "Electron 版本不符，需要 $EXPECTED，实际 $ACTUAL。请重新执行 npm ci --include=dev。" >&2
  exit 1
fi
STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/AgentNotch-build.XXXXXXXX")"
STAGE_APP="$STAGE_DIR/AgentNotch.app"
trap 'rm -rf "$STAGE_DIR"' EXIT

if [[ ! -f "$ROOT_DIR/node_modules/ws/index.js" ]]; then
  echo "Missing WebSocket dependency. Run npm ci --include=dev before building." >&2
  exit 1
fi

echo "==> 1/5 Staging standalone AgentNotch.app runtime..."
ditto "$RUNTIME" "$STAGE_APP"

echo "==> 2/5 Replacing app source with clean AgentNotch codebase..."
rm -f "$STAGE_APP/Contents/Resources/default_app.asar" "$STAGE_APP/Contents/Resources/electron.icns"
mkdir -p "$STAGE_APP/Contents/Resources/app"
cp "$ROOT_DIR/package.json" "$STAGE_APP/Contents/Resources/app/package.json"
python3 - "$ROOT_DIR/src" "$STAGE_APP/Contents/Resources/app/src" <<'COPY'
import pathlib, shutil, sys
root, destination = map(pathlib.Path,sys.argv[1:])
for f in root.rglob('*'):
    rel = f.relative_to(root)
    if f.is_symlink(): raise SystemExit("Unexpected link in source: " + str(rel))
    if any(p.startswith('.') for p in rel.parts) or f.suffix not in {'.js','.html','.css','.m'}: continue
    (destination / rel.parent).mkdir(parents=True,exist_ok=True)
    shutil.copy2(f,destination / rel)
COPY
mkdir -p "$STAGE_APP/Contents/Resources/app/node_modules"
cp -R "$ROOT_DIR/node_modules/ws" "$STAGE_APP/Contents/Resources/app/node_modules/ws"
ln -s "src/scripts" "$STAGE_APP/Contents/Resources/app/scripts"

if [[ -f "$ROOT_DIR/assets/icon.icns" ]]; then
  cp "$ROOT_DIR/assets/icon.icns" "$STAGE_APP/Contents/Resources/icon.icns"
fi

for f in LICENSE THIRD_PARTY_NOTICES.md; do
  [[ -f "$ROOT_DIR/$f" ]] && cp "$ROOT_DIR/$f" "$STAGE_APP/Contents/Resources/$f"
done
mkdir -p "$STAGE_APP/Contents/Resources/licenses"
cp "$DIST/LICENSE" "$STAGE_APP/Contents/Resources/licenses/Electron-LICENSE"
cp "$DIST/LICENSES.chromium.html" "$STAGE_APP/Contents/Resources/licenses/LICENSES.chromium.html"
cp "$ROOT_DIR/node_modules/ws/LICENSE" "$STAGE_APP/Contents/Resources/licenses/ws-LICENSE"

# Remove old localized Electron display name overrides
rm -rf "$STAGE_APP/Contents/Resources/"*.lproj

echo "==> 3/5 Rebranding executable, Helpers, and Info.plist..."
mv "$STAGE_APP/Contents/MacOS/Electron" "$STAGE_APP/Contents/MacOS/AgentNotch"

python3 - "$STAGE_APP" <<'PY'
import json, os, plistlib, shutil, sys

stage = sys.argv[1]
main_plist_path = os.path.join(stage, "Contents", "Info.plist")
with open(main_plist_path, "rb") as f:
    pl = plistlib.load(f)

pl.pop("ElectronAsarIntegrity", None)
pl["CFBundleIconFile"] = "icon.icns"
pl["CFBundleName"] = "AgentNotch"
pl["CFBundleDisplayName"] = "AgentNotch"
pl["CFBundleExecutable"] = "AgentNotch"
pl["CFBundleIdentifier"] = "com.agentnotch.app"
with open(os.path.join(stage, "Contents", "Resources", "app", "package.json")) as package:
    pl["CFBundleShortVersionString"] = pl["CFBundleVersion"] = json.load(package)["version"]
pl["LSUIElement"] = True
pl["NSMicrophoneUsageDescription"] = "AgentNotch 使用麦克风录制语音备忘，停止后保存到这台 Mac 的录音库。"
pl["NSAppleEventsUsageDescription"] = "AgentNotch 需要通过系统事件聚焦并跳转到对应的 AI 应用窗口。"

with open(main_plist_path, "wb") as f:
    plistlib.dump(pl, f)

fw_dir = os.path.join(stage, "Contents", "Frameworks")
helpers = [
    ("Electron Helper.app", "AgentNotch Helper.app", "Electron Helper", "AgentNotch Helper", "com.agentnotch.app.helper"),
    ("Electron Helper (GPU).app", "AgentNotch Helper (GPU).app", "Electron Helper (GPU)", "AgentNotch Helper (GPU)", "com.agentnotch.app.helper.gpu"),
    ("Electron Helper (Plugin).app", "AgentNotch Helper (Plugin).app", "Electron Helper (Plugin)", "AgentNotch Helper (Plugin)", "com.agentnotch.app.helper.plugin"),
    ("Electron Helper (Renderer).app", "AgentNotch Helper (Renderer).app", "Electron Helper (Renderer)", "AgentNotch Helper (Renderer)", "com.agentnotch.app.helper.renderer"),
]

for old_bundle, new_bundle, old_bin, new_bin, new_id in helpers:
    old_p = os.path.join(fw_dir, old_bundle)
    new_p = os.path.join(fw_dir, new_bundle)
    if not os.path.isdir(old_p):
        raise SystemExit("Missing Electron helper: " + old_bundle)
    shutil.move(old_p, new_p)
    old_exec = os.path.join(new_p, "Contents", "MacOS", old_bin)
    new_exec = os.path.join(new_p, "Contents", "MacOS", new_bin)
    shutil.move(old_exec, new_exec)
    hp_path = os.path.join(new_p, "Contents", "Info.plist")
    with open(hp_path, "rb") as f:
        hpl = plistlib.load(f)
    hpl["CFBundleName"] = new_bin
    hpl["CFBundleDisplayName"] = new_bin
    hpl["CFBundleExecutable"] = new_bin
    hpl["CFBundleIdentifier"] = new_id
    with open(hp_path, "wb") as f:
        plistlib.dump(hpl, f)
PY

# Optional quota helper.
CLI_SRC="${QUOTA_CLI:-$ROOT_DIR/assets/bin/CodexBarCLI}"
if [[ -x "$CLI_SRC" ]]; then
  CLI_DIR="$(dirname "$CLI_SRC")"
  mkdir -p "$STAGE_APP/Contents/Helpers"
  codesign --verify --strict "$CLI_SRC"
  cp "$CLI_SRC" "$STAGE_APP/Contents/Helpers/CodexBarCLI"
  ditto "$CLI_DIR/CodexBar_CodexBarCore.bundle" "$STAGE_APP/Contents/Helpers/CodexBar_CodexBarCore.bundle"
elif [[ -n "${QUOTA_CLI:-}" ]]; then
  echo "指定的 QUOTA_CLI 不可执行。" >&2
  exit 1
else
  echo "未内置可选额度工具，相关平台将尝试使用用户安装的 CodexBar。"
fi

echo "==> 4/5 Ad-hoc signing AgentNotch.app..."
xattr -cr "$STAGE_APP" 2>/dev/null || true
mkdir -p "$STAGE_APP/Contents/Helpers"
OBSERVER="$STAGE_APP/Contents/Helpers/AgentNotchClipboard"
xcrun clang -fobjc-arc -O2 -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 -framework AppKit \
  "$ROOT_DIR/src/native/clipboard-observer.m" -o "$OBSERVER"
codesign --force --sign - "$OBSERVER"

for item in "$STAGE_APP/Contents/Frameworks/"*.framework "$STAGE_APP/Contents/Frameworks/"*.app; do
  codesign --force --deep --sign - "$item"
done
codesign --force --sign - "$STAGE_APP"
codesign --verify --deep --strict "$STAGE_APP"

# Verify the round trip before publishing a build or moving an installed app.
archive_verified_app() {
  local source="$1" output="$2" tmp
  tmp="$(mktemp -d "$STAGE_DIR/archive.XXXXXXXX")"
  ditto -c -k --sequesterRsrc --keepParent "$source" "$tmp/AgentNotch.app.zip"
  ditto -x -k "$tmp/AgentNotch.app.zip" "$tmp/restore"
  codesign --verify --deep --strict "$tmp/restore/AgentNotch.app"
  python3 - "$source" "$tmp/restore/AgentNotch.app" <<'PY'
import filecmp, os, sys
from pathlib import Path

def entries(root):
    return {p.relative_to(root) for p in root.rglob('*')}

source, restored = map(Path, sys.argv[1:])
paths = entries(source)
if paths != entries(restored):
    raise SystemExit("归档目录与原应用不一致")
for name in paths:
    a, b = source / name, restored / name
    if a.is_symlink() or b.is_symlink():
        same = a.is_symlink() and b.is_symlink() and os.readlink(a) == os.readlink(b)
    else:
        same = (a.is_dir() and b.is_dir()) or (a.is_file() and b.is_file()
                and (a.stat().st_mode & 0o111) == (b.stat().st_mode & 0o111)
                and filecmp.cmp(a, b, shallow=False))
    if not same:
        raise SystemExit(f"归档校验失败 {name}")
PY
  mkdir -p "$(dirname "$output")"
  if [[ -L "$output" || -d "$output" ]]; then
    echo "输出位置不是普通文件，已停止。" >&2
    exit 1
  fi
  local pending
  pending="$(mktemp "$output.XXXXXXXX")"
  cp "$tmp/AgentNotch.app.zip" "$pending"
  cmp "$tmp/AgentNotch.app.zip" "$pending"
  mv -f "$pending" "$output"
}

if [[ "$TARGET_APP" != /Applications/AgentNotch.app ]]; then
  output="$TARGET_APP.zip"
  if [[ -e "$output" ]]; then
    python3 - "$output" <<'CHECK'
import plistlib,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    assert_id = plistlib.loads(z.read("AgentNotch.app/Contents/Info.plist")).get("CFBundleIdentifier")
    if assert_id != "com.agentnotch.app": raise SystemExit("拒绝替换非 AgentNotch 文件")
CHECK
  fi
  echo "==> 5/5 Archiving to $output..."
  archive_verified_app "$STAGE_APP" "$output"
  echo "DONE: Verified $output"
  exit 0
fi

echo "==> 5/5 Installing to $TARGET_APP..."
if ps -axo comm= | grep -Fx "$TARGET_APP/Contents/MacOS/AgentNotch" >/dev/null; then
  echo "请先退出正在运行的 AgentNotch，再安装新版本。旧版仍保留。"
  exit 1
fi
mkdir -p "$(dirname "$TARGET_APP")"
if [[ -e "$TARGET_APP" ]]; then
  if [[ -L "$TARGET_APP" || "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$TARGET_APP/Contents/Info.plist")" != com.agentnotch.app ]]; then
    echo '目标不是预期的 AgentNotch 应用，已停止替换。' >&2
    exit 1
  fi
  # The previous app is only kept during this transaction.
  if ps -axo comm= | grep -Fx "$TARGET_APP/Contents/MacOS/AgentNotch" >/dev/null; then
    echo '安装期间应用已启动，已保留原安装版。' >&2
    exit 1
  fi
fi
# Keep rollback outside the staging directory until the new signature passes.
swap="$(mktemp -d "/Applications/.AgentNotch-swap.XXXXXXXX")"
rollback() {
  if [[ -d "$swap/previous" && ! -e "$TARGET_APP" ]]; then
    mv "$swap/previous" "$TARGET_APP" || echo "请从 $swap/previous 恢复" >&2
  fi
  rmdir "$swap" 2>/dev/null || true
}
trap 'rollback; rm -rf "$STAGE_DIR"' EXIT
if [[ -d "$TARGET_APP" ]]; then mv "$TARGET_APP" "$swap/previous"; fi
mv "$STAGE_APP" "$TARGET_APP"
if ! codesign --verify --deep --strict "$TARGET_APP"; then
  mv "$TARGET_APP" "$STAGE_DIR/failed"
  exit 1
fi
touch "$TARGET_APP"
if [[ -d "$swap/previous" ]]; then mv "$swap/previous" "$STAGE_DIR/previous"; fi
echo "DONE: Installed $TARGET_APP"
