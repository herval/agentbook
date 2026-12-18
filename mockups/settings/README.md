# Settings, four ways (mock)

Settings in four directions to pick from, on the app's own stylesheet, themes, artwork and icons. Calm was picked and built (`web/components/people/SetRows.tsx`, `Settings.tsx` and the cards beside them); Connectors kept the app's own cards.

`node mockups/settings/build.mjs <out-dir>` writes a folder that opens on its own. `#calm`, `#calm/vault`, `#calm/connectors`, `#menu/general`, `#menu/devices`, `#menu/keys`, `#menu/account`, `#index` and `#board` start on those. The people, machines and keys are made up.

- **Calm**: today's page. The profile header, the tabs, the list, the cards and their order stay. Inside each card there are only plain rows, the name at left and the state or the control at right.
- **Menu**: eleven sections become four words, General, Devices, Keys and Account, and each is one page of plain rows.
- **Index**: every setting on one screen, its value at the end of its line. A line opens in place; Find dims the rest.
- **Board**: the theme's artwork, the devices and the connectors drawn as objects on one grid.

## In Menu, Index and Board

1. **Settings has the whole page.** The profile's header took 340 of a laptop's 900 px before the first switch.
2. **Updates and Machines are one list**, and what a passkey still waits for is on the passkey.
3. **No paragraphs.** "Private terminals" becomes "Show terminal threads", the other way around, and "Auto-archive" becomes "Archive merged threads".
4. **Yellow only where something needs you**: a machine with an update to take.
5. **Delete account is a button**, where the page now tells you to run `agentbook logout`.

The first layouts of these three came from Juice; they're redrawn in agentbook's type and colors.

## In Calm

1. **No paragraphs, and yellow only for an update to take**, as above. "Private terminals" becomes "Hide terminal threads", so the switch keeps its direction.
2. **The list stays in view as you scroll.** `agentbook.css` meant that before, but `.prof-col:has(.set-nav) > div` matched nothing, because the list wasn't in a div.
3. **Deleting still goes through `agentbook logout` and the sign-in relay's page**, so nothing new is needed from the server.
