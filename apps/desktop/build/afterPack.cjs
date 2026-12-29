const fs = require('node:fs')
const path = require('node:path')

/**
 * Optimizes Linux unpacked output before AppImage/tar.gz packaging:
 * 1. Prunes unused Chromium locale .pak files (retains en-US.pak only) to keep AppImage lightweight.
 * 2. Wraps the Electron binary so --no-sandbox is applied automatically on distros
 *    restricting unprivileged user namespaces (e.g. Ubuntu 24.04+ AppArmor), and
 *    --gtk-version=3 is passed so GNOME/GTK4 desktops do not dlopen libgtk-4 into
 *    a binary linked against libgtk-3.so.0.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') {
    return
  }

  const appOutDir = context.appOutDir
  const localesDir = path.join(appOutDir, 'locales')
  if (fs.existsSync(localesDir)) {
    let removed = 0
    for (const entry of fs.readdirSync(localesDir)) {
      if (entry !== 'en-US.pak') {
        fs.rmSync(path.join(localesDir, entry), { force: true })
        removed += 1
      }
    }
    console.log(`[afterPack] Pruned ${removed} unused Chromium locale files`)
  }

  const exeName = context.packager.executableName || 'nunasync'
  const binPath = path.join(appOutDir, exeName)
  const realBinPath = path.join(appOutDir, `${exeName}.bin`)

  if (fs.existsSync(binPath) && !fs.existsSync(realBinPath)) {
    fs.renameSync(binPath, realBinPath)
    const wrapper = `#!/bin/sh
case "$0" in
  */*) HERE="\${0%/*}" ;;
  *) HERE="." ;;
esac
HERE="$(cd "$HERE" && pwd)"
SANDBOX_FLAG=""
if [ -r /proc/sys/kernel/unprivileged_userns_clone ]; then
  IFS= read -r _val < /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || _val=""
  [ "$_val" = "0" ] && SANDBOX_FLAG="--no-sandbox"
fi
if [ -z "$SANDBOX_FLAG" ] && [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then
  IFS= read -r _val < /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || _val=""
  [ "$_val" = "1" ] && SANDBOX_FLAG="--no-sandbox"
fi
GTK_FLAG="--gtk-version=3"
for _arg in "$@"; do
  case "$_arg" in
    --gtk-version=*) GTK_FLAG="" ; break ;;
  esac
done
exec "$HERE/${exeName}.bin" $SANDBOX_FLAG $GTK_FLAG "$@"
`
    fs.writeFileSync(binPath, wrapper, { mode: 0o755 })
    console.log(`[afterPack] Wrapped ${exeName} with cross-distro sandbox detection launcher`)
  }
}
