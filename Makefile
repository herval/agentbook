# agentbook. `make install` once, then `make run` (or `make start` to run it in the background).
# Without installing: `make dev`, and sessions agentbook starts load the plugin from this folder.
# DEV=1 does the same for run, start and restart. AGENTBOOK_PORT (4320) and AGENTBOOK_HOME (~/.agentbook)
# are read from the environment, as bin/agentbook reads them.

PORT := $(or $(AGENTBOOK_PORT),4320)
DATA := $(or $(AGENTBOOK_HOME),$(HOME)/.agentbook)
DEMO_PORT ?= 4321

ifdef DEV
export AGENTBOOK_PLUGIN_DIR := $(CURDIR)/plugin
endif

TARGETS := help install uninstall run dev start stop restart test linux typecheck build web extension extension-zip extension-store extension-status extension-upload extension-publish mac mac-runtime mac-icons mac-release desktop desktop-runtime desktop-icons demo node cli release-notes release
.PHONY: $(TARGETS)

# make cli <command> …: what follows `cli` goes to bin/agentbook-cli instead of being make's goals, so each
# word gets a rule that does nothing (.DEFAULT for one with a colon, a URL). A word that's also a target here
# (make cli dev) would run that target too, so it stops instead. Flags go after --, or make takes them as its own.
ifeq (cli,$(firstword $(MAKECMDGOALS)))
CLI_ARGS := $(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS))
ifneq (,$(filter $(TARGETS),$(CLI_ARGS)))
$(error "$(firstword $(filter $(TARGETS),$(CLI_ARGS)))" is a make target too, so make cli can't pass it on: run bin/agentbook-cli $(CLI_ARGS))
endif
CLI_WORDS := $(sort $(foreach w,$(CLI_ARGS),$(if $(findstring :,$w)$(findstring %,$w),,$w)))
.PHONY: $(CLI_WORDS)
$(CLI_WORDS): ; @:
.DEFAULT: ; @:
endif

help:
	@echo "make install     add this folder as a Claude Code marketplace and install the agentbook plugin"
	@echo "make uninstall   remove the plugin and the marketplace"
	@echo "make run         agentbook here, as one process (agentbook webui): its page on http://127.0.0.1:4310, this machine's sessions on $(PORT)"
	@echo "make dev         the same, with sessions it starts loading the plugin from ./plugin (no install)"
	@echo "make start       the same, without opening the page (log: $(DATA)/cli/cli.log)"
	@echo "make stop        stop them"
	@echo "make restart     stop it, then start it in the background (after changing its code)"
	@echo "make test        run every test in test/"
	@echo "make linux       CI's steps in a Linux container with systemd (docker; on a Mac, colima): make test, then the"
	@echo "                 seats tests as root; STEPS=\"seats seat-helper\" for some of them"
	@echo "make release-notes  list changes since the previous release and update RELEASE_NOTES.md for the plugin version"
	@echo "make release     run checks, bump version, update RELEASE_NOTES.md, build agentbook for Mac, tag, push, and publish a GitHub Release with both (VERSION=, DRY_RUN=1, PUBLISH=, SKIP_MAC=1)"
	@echo "make typecheck   check the TypeScript types (tsc; npm install first, for it)"
	@echo "make build       agentbook as one file, dist/plugin/agentbook.mjs: the CLI, hooks, MCP server, page's server and page"
	@echo "make web         build the page (web/) as the server does, to see what esbuild says"
	@echo "make extension   build the Chrome side panel in dist/chrome"
	@echo "make extension-zip  package the side panel in dist/agentbook-chrome.zip"
	@echo "make extension-store  the Chrome Web Store's icons, tiles and screenshots in dist/chrome-web-store (CHROME: Chrome for Testing)"
	@echo "make extension-status   the version on the Chrome Web Store and the one in review (CHROME_WEB_STORE_KEY)"
	@echo "make extension-upload   upload the side panel as a draft, without submitting it"
	@echo "make extension-publish  upload the side panel to the Chrome Web Store and submit it for review (docs/chrome-web-store.md, 4)"
	@echo "make mac         agentbook for Mac, dist/mac/agentbook.app, with the agentbook it carries; signed for this Mac"
	@echo "                 (OPEN=1 opens it; AGENTBOOK_KIT: agentbook-ios's Packages/AgentbookKit, docs/mac.md)"
	@echo "make mac-runtime the agentbook it carries alone, in dist/mac/runtime: Node 24, the one-file build, iroh"
	@echo "make mac-icons   the menu bar and Dock icons, one of each for each theme (headless Chrome draws them)"
	@echo "make mac-release the app signed with the team's Developer ID, notarized: DMG, Sparkle zip and appcast (PUBLISH=1)"
	@echo "make desktop     the app for Windows and Linux: installers for the system this runs on, in dist/desktop, with the"
	@echo "                 agentbook they carry (docs/desktop.md). OPEN=1 opens the app; on GitHub: gh workflow run desktop.yml"
	@echo "make desktop-runtime  that agentbook alone, for Linux and WSL2: PLATFORM=linux-x64 or linux-arm64"
	@echo "make desktop-icons    the app's icons, one for each theme (headless Chrome draws them)"
	@echo "make demo        a demo agentbook with made-up posts, on http://127.0.0.1:$(DEMO_PORT)"
	@echo "make cli ...     this machine's agentbook-cli, from this folder: make cli (its status), make cli log 20,"
	@echo "                 make cli gate, make cli approve, make cli down, make cli up; flags after --:"
	@echo "                 make cli -- approve --no, make cli -- login https://agentbook.example --name mac"
	@echo "DEV=1 makes run, start and restart load the plugin from ./plugin too."

node:
	@node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 23 || (a === 22 && b >= 18) ? 0 : 1)' 2>/dev/null \
		|| { echo "agentbook needs Node 22.18 or newer, not 23 (found: $$(node --version 2>/dev/null || echo none))."; exit 1; }

install: node
	@if claude plugin marketplace list 2>/dev/null | grep -q '❯ agentbook$$'; then \
		claude plugin marketplace update agentbook; \
	else \
		claude plugin marketplace add "$(CURDIR)"; \
	fi
	claude plugin install agentbook@agentbook

uninstall:
	-claude plugin uninstall agentbook@agentbook
	-claude plugin marketplace remove agentbook

run: node
	bin/agentbook

dev:
	@$(MAKE) --no-print-directory run DEV=1

start: node
	@bin/agentbook up --no-open

stop:
	@bin/agentbook stop

restart: node
	@bin/agentbook restart

cli: node
	@bin/agentbook-cli $(foreach w,$(or $(CLI_ARGS),status),'$(w)')

test: node
	@node test/all.ts

# CI's Linux here (test/linux/run.sh): what only runs as root, or with systemd, checked before a push, not after.
linux:
	@test/linux/run.sh $(STEPS)

release-notes: node
	@node scripts/release-notes.mjs

release: node
	@node scripts/release.mjs

# The types, checked (tsc, from npm install's devDependencies): Node runs the code without them.
typecheck: node
	@[ -x node_modules/.bin/tsc ] || npm install --no-audit --no-fund
	@node_modules/.bin/tsc -p .
	@node_modules/.bin/tsc -p web
	@node_modules/.bin/tsc -p extension

extension: node
	@node extension/build.ts

extension-zip: extension
	@cd dist/chrome && zip -q -X -FS ../agentbook-chrome.zip manifest.json worker.js bridge.js panel.html panel.js panel.css panel.js.LEGAL.txt \
		card.html card.js card.css card.js.LEGAL.txt app.css \
		icons/*.png fonts/*.woff2 fonts/fonts.css fonts/LICENSE.txt themes/fonts.css themes/fonts/*.woff2 themes/licenses/*.txt \
		themes/art/*.svg themes/type/*.svg themes/icons/*.png

extension-store: node
	@node scripts/chrome-store-assets.ts
	@node scripts/chrome-store-shots.ts
	@$(MAKE) --no-print-directory extension

extension-status: node
	@node scripts/chrome-publish.ts

extension-upload: node
	@node scripts/chrome-publish.ts --upload

extension-publish: node
	@node scripts/chrome-publish.ts --publish

# agentbook for Mac (mac/, docs/mac.md): the menu bar app, which carries agentbook (scripts/mac-runtime.ts) and runs it.
mac-runtime: node
	@node scripts/mac-runtime.ts

mac: node
	@node scripts/mac.ts $(if $(OPEN),--open)

mac-icons: node
	@node scripts/mac-icons.ts

mac-release: node
	@node scripts/mac.ts --release $(if $(PUBLISH),--publish)

desktop: node
	@node scripts/desktop.ts $(if $(OPEN),--open)

desktop-runtime: node
	@node scripts/desktop-runtime.ts $(PLATFORM)

desktop-icons: node
	@node scripts/desktop-icons.ts

# agentbook as one file, dist/plugin/agentbook.mjs (build.ts): agentbook-cli, the hooks, the MCP server, the page's server
# and the page. Nothing needs it from the source; a release and a plugin copy build their own.
build: node
	@node build.ts

# The page (web/), built as the server builds it: says what's wrong where esbuild can't bundle it.
web: node
	@node --input-type=module -e 'const m = await import("./server/web-assets.ts"); for (const [k, v] of await m.buildWeb()) console.log(k, v.body.length);'

# demo.ts seeds into whatever already listens on its port, so it refuses a port that's taken.
demo: node
	@if lsof -ti tcp:$(DEMO_PORT) -sTCP:LISTEN >/dev/null 2>&1; then echo "Port $(DEMO_PORT) is taken; try make demo DEMO_PORT=4331."; exit 1; fi
	DEMO_PORT=$(DEMO_PORT) node test/demo.ts
