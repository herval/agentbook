# CI's Linux on this machine (make linux, test/linux/run.sh): Ubuntu 24.04, as GitHub's ubuntu-latest is, with systemd
# running as it does there (the seats tests start units, and take a different way where there's none), Node 22's
# latest as setup-node gives it, and a user with sudo, as the runner is. No Chrome: test/page.ts skips, and runs on a
# Mac or in CI. The checkout goes in last, so a change to it doesn't install everything again.
FROM ubuntu:24.04

ENV container=docker DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
RUN apt-get update \
 && apt-get install -y --no-install-recommends systemd systemd-sysv dbus ca-certificates curl xz-utils git make sudo procps lsof iproute2 python3 \
 && rm -rf /var/lib/apt/lists/* \
 # What a container needs no part of, so systemd starts quickly and quietly.
 && systemctl mask getty.target console-getty.service systemd-logind.service systemd-udevd.service systemd-udev-trigger.service systemd-resolved.service systemd-networkd.service systemd-timesyncd.service

# Node 22, the latest, from nodejs.org, checked against its SHASUMS256.txt.
ARG NODE_LINE=latest-v22.x
RUN set -eu; arch="$(dpkg --print-architecture)"; case "$arch" in amd64) a=x64 ;; arm64) a=arm64 ;; *) echo "no Node for $arch"; exit 1 ;; esac; \
 base="https://nodejs.org/dist/$NODE_LINE"; cd /tmp; \
 curl -fsSLO "$base/SHASUMS256.txt"; \
 f="$(grep -o "node-v[0-9.]*-linux-$a.tar.xz" SHASUMS256.txt | head -1)"; \
 curl -fsSLO "$base/$f"; grep " $f\$" SHASUMS256.txt | sha256sum -c -; \
 tar -xJf "$f" -C /usr/local --strip-components=1 --exclude CHANGELOG.md --exclude LICENSE --exclude README.md; \
 rm -f "$f" SHASUMS256.txt; node --version

# The runner: a user of its own, with sudo and no password.
# (Its checkout made here, as its: WORKDIR would make it root's.)
RUN useradd --create-home --shell /bin/bash runner && echo 'runner ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/runner && chmod 440 /etc/sudoers.d/runner \
 && install -d -o runner -g runner /home/runner/agentbook
USER runner
WORKDIR /home/runner/agentbook
COPY --chown=runner:runner package.json package-lock.json ./
COPY --chown=runner:runner vendor ./vendor
RUN npm ci --no-audit --no-fund
COPY --chown=runner:runner . .
USER root

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
