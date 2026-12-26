#!/bin/bash
# A small desktop with a panel, a tray and notifications, and try.ts in it (linux.sh).
export DISPLAY=:7 XDG_CURRENT_DESKTOP=XFCE XFCE_PANEL_MIGRATE_DEFAULT=1 XDG_SESSION_TYPE=x11
Xvfb :7 -screen 0 1440x900x24 > /dev/null 2>&1 &
for i in $(seq 50); do xdpyinfo > /dev/null 2>&1 && break; sleep 0.2; done
dbus-update-activation-environment --systemd DISPLAY XDG_CURRENT_DESKTOP 2> /dev/null
echo "session ${XDG_SESSION_ID:-none}, bus ${DBUS_SESSION_BUS_ADDRESS:-none}"
xfconf-query -c xsettings -p /Net/ThemeName -n -t string -s Greybird 2> /dev/null
xfconf-query -c xsettings -p /Net/IconThemeName -n -t string -s elementary-xfce 2> /dev/null
xfsettingsd > /dev/null 2>&1 &
xfwm4 > /dev/null 2>&1 &
xfdesktop > /dev/null 2>&1 &
xfce4-panel > /dev/null 2>&1 &
"$(ls /usr/lib/*/polkit-mate/polkit-mate-authentication-agent-1 /usr/libexec/polkit-mate-authentication-agent-1 2> /dev/null | head -1)" > /tmp/polkit-agent.log 2>&1 &
sleep 4
exec "$NODE" desktop/test/try.ts "$@"
