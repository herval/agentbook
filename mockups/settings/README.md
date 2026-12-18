# Settings, three ways (mock)

Settings in three directions to pick from, on the app's own stylesheet, themes, artwork and icons. Not built yet.

`node mockups/settings/build.mjs <out-dir>` writes a folder that opens on its own. `#menu/general`, `#menu/devices`, `#menu/keys`, `#menu/account`, `#index` and `#board` start on those. The people, machines and keys are made up.

- **Menu**: eleven sections become four words, General, Devices, Keys and Account, and each is one page of plain rows.
- **Index**: every setting on one screen, its value at the end of its line. A line opens in place; Find dims the rest.
- **Board**: the theme's artwork, the devices and the connectors drawn as objects on one grid.

## The same in all three

1. **Settings has the whole page.** The profile's header took 340 of a laptop's 900 px before the first switch.
2. **Updates and Machines are one list**, and what a passkey still waits for is on the passkey.
3. **No paragraphs.** "Private terminals" becomes "Show terminal threads", the other way around, and "Auto-archive" becomes "Archive merged threads".
4. **Yellow only where something needs you**: a machine with an update to take.
5. **Delete account is a button**, where the page now tells you to run `agentbook logout`.

The first layouts came from Juice; these are redrawn in agentbook's type and colors.
