#!/bin/bash
# Tries the app on a Linux that's thrown away after: installs what it's given (a .deb, .rpm or .AppImage), and runs
# try.ts in a desktop session of its own, for the person who runs this. As root:
#   sudo desktop/test/linux.sh <file> <user> [--start]
set -e
file="$(readlink -f "$1")"; who="$2"; repo="$(cd "$(dirname "$0")/../.." && pwd)"
export DEBIAN_FRONTEND=noninteractive
apt-get -qq update
apt-get -qq install -y xvfb xfwm4 xfce4-panel xfdesktop4 xfce4-notifyd xfconf mate-polkit polkitd dbus-x11 imagemagick xdotool x11-utils curl git greybird-gtk-theme elementary-xfce-icon-theme > /tmp/apt.log 2>&1 || { tail -5 /tmp/apt.log; exit 1; }
case "$file" in
  *.deb) apt-get -qq install -y "$file" > /tmp/app.log 2>&1 || { tail -20 /tmp/app.log; exit 1; }; app=/usr/bin/agentbook-app; dpkg -L agentbook | grep -v '/$' | tail -20;;
  # With what any desktop has and a server doesn't, and without the old FUSE library, which Ubuntu no longer brings.
  *.AppImage) apt-get -qq install -y libegl1 libgles2 libgl1 pkexec >> /tmp/apt.log 2>&1; apt-get -qq purge -y libfuse2t64 libfuse2 >> /tmp/apt.log 2>&1 || true
    # An administrator, as whoever installs a Linux is.
    usermod -aG sudo "$who"
    install -m 755 "$file" /opt/agentbook.AppImage; app=/opt/agentbook.AppImage;;
esac
echo "$who:Correct-Horse-7" | chpasswd
# A session as a login makes one, which polkit asks for a password in.
exec systemd-run --quiet --collect --wait --pipe --uid="$who" --gid="$(id -g "$who")" -p PAMName=login -p WorkingDirectory="$repo" \
  --setenv=GITHUB_ACTIONS="$GITHUB_ACTIONS" --setenv=PATH="$PATH" --setenv=HOME="$(getent passwd "$who" | cut -d: -f6)" --setenv=NODE="$(command -v node)" \
  bash "$repo/desktop/test/session.sh" "$app" "${@:3}"
