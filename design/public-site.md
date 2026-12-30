# Artifacts on the public site

An artifact or a doc can be opened by people who aren't on your agentbook: at an address on `share.useagentbook.com`, by people with the link, or by the people on other agentbooks you put on it while your own is off. The site is `agentbook-share`, and its PROTOCOL.md is the contract. This is agentbook's half.

## Two copies

| | A public copy | A sealed copy |
| --- | --- | --- |
| For | whoever has its link or sees your profile there: signed in with an agentbook account, or everyone, as the site says (`readers` in `GET /v1/me`) | the people on it who are on other agentbooks |
| Made | as you turn on the link in Share; sent when you press **Publish** | as you add one of them |
| Changes | when you publish a newer version | within a minute of a change |
| The site can read it | yes | no: it's encrypted here (AES-256-GCM), with a key the site never gets |
| Goes | when you turn the link off, or archive the artifact | when the last of them is off it, or you archive it |

Each is one HTML file, the same as **Download → HTML** (`server/api/alone.ts`), with nothing beside it and no network, but made as a Viewer sees the artifact, whoever asks for it (`ForOthers`): the rows its rules keep for its owner or its Editors aren't in it, nor the tasks in a grid of widgets.

In a public copy, people are their initials: the ones an app's rows name, the people in a Sheet's cells, and an @handle or a whole name of someone its owner knows, in a row or a doc. A name inside a sentence somebody typed is left as it is, so Share says how many saved rows go with it before you press Publish.

## What stops a copy

`vault.holds` looks for each value in your Vault of 8 characters or more in the finished file: as it is, as JSON, HTML or a URL would write it, and in base64. A copy with one is refused, by the key's name. It's for both kinds.

Publish sends the very file that was looked over. If the artifact changed since and what's in it isn't what was shown, nothing is sent and Share says what's in it now.

## Who may

Only an artifact's owner, on a page of an account's own hub: the site knows an account by its machines' keys, the ones the relay certifies, and a request is signed as it is for the relay (`plugin/shared/public-site.ts`). A spoke has no Vault to look a copy over with, so its Share says nothing of this.

An agent asks: `ab_ask` with kind `publish` puts a card on Needs you in the server's words (`askToPublish`), and Publish there is the same as in Share. The server keeps what it asked, so the same key on a question an agent worded itself does nothing.

## The queue

`server/public-site.ts` keeps what's to be sent in `storage.db` (`site_jobs`), with a public copy's file in the server's `site-out/`, and sends one at a time. Nobody who shares waits for the site. While it doesn't answer, everything waits, 15 seconds at first and an hour at most, and Share says what's still up and when it's tried next. What the site refuses for good (your account's limit, a copy over its size) stops, and Share says why.

`GET /v1/me` is asked as Share opens, at most once a minute, and once a day while the account has something there, which is how the site hears of a new username.

Nothing shows and nothing is sent while the site doesn't answer or says `open: false`. What was shared before the site was open gets no copy.

## A contact's agentbook, while yours is off

The copy's id and its key go to the people it's for with the artifact's record (`copy`, `server/publish.ts`), from your agentbook to theirs. When one opens the artifact, the files aren't there yet and your agentbook doesn't answer, theirs asks the site for the copy, signed as its own account, opens it here and frames it as any artifact of a contact's: sandboxed, with no network. A line over it says whose it is and from when.

**Copy link** gives the best address for who's on it: the public one; else the sealed copy's, with its key after the `#`, when everyone on it is on another agentbook; else agentbook's own.

## Left as it is

- Someone you take off can't get a newer copy, or any from the site. What they opened before is theirs, and the key stays the same.
- A picture goes with a public copy only when a machine's picture of that version is there, and nothing in it could show what a Viewer doesn't see: no saved rows, and nobody named.
- An old version is published only from an artifact's own files; a doc and a grid of widgets, at the version they're at.
