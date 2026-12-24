# Security

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: [Report a vulnerability](https://github.com/ACHultman/make-the-ferry/security/advisories/new). It goes to me and nobody else. Please do not open a public issue for something exploitable.

This is one person's side project. I will answer when I can, and I would rather hear about something small than not hear about it. Only the latest tagged release gets fixes.

## What this server does, and what it trusts

It is a local process that an MCP client starts and talks to over stdio. It has no listening socket, no credentials, and no tool that writes anything except its own cache.

- **Network.** One outbound HTTPS GET to one URL, the schedule feed, at most a few times a day. The URL is fixed unless `MAKE_THE_FERRY_FEED_URL` is set. Tool arguments never choose where a request goes.
- **Disk.** It writes two files, `feed.zip` and `feed.json`, into its cache directory. With `MAKE_THE_FERRY_FEED_PATH` set it reads that one file and writes nothing.
- **Environment variables are trusted.** Whoever sets them already runs code as you. They can point the server at any URL or any file. That is configuration, not a hole.
- **The feed is not trusted.** It is someone else's file arriving over the network. Downloads are capped at 25 MB while they are being read, each file inside the zip at 64 MB unpacked, only eight known file names are unpacked, nothing is written to a path taken from the archive, and a download that does not parse never replaces a good copy. A hostile or broken feed should cost you a refusal, not memory or files.
- **Feed contents reach the model.** Terminal and route names from the feed are returned as text. If the feed's publisher, or whoever you pointed `MAKE_THE_FERRY_FEED_URL` at, put instructions in a terminal name, your model will read them. The default feed is plain schedule data. I do not sanitise it beyond parsing it.
- **Tool arguments are not trusted.** They are validated against the declared schemas, bounded in length, and used only to look things up in the parsed schedule.

## The web app

A static page on GitHub Pages. It has no backend, no accounts and no cookies. It keeps your last route, favourites and travel-time presets in `localStorage`, and a copy of the schedule in the Cache API, on your device only.

- A content security policy in the page allows scripts, styles, images and requests from its own origin and nothing else. There are no inline scripts or styles. `frame-ancestors` cannot be set from a `<meta>` policy and GitHub Pages does not let me set headers, so the page can be framed.
- Its schedule data is built in GitHub Actions from the same untrusted feed, through the same parser and limits as above. Names from the feed are put into the page as text, never as HTML.
- The workflow that deploys the site can write to Pages and to issues, and can request the identity token that a Pages deploy needs. It cannot write to the repository.

## Not in scope

- Wrong ferry times. That is a bug, and a public issue is the right place.
- Anything that needs the attacker to already control your environment variables, your cache directory, or the MCP client.
- Installing from git runs this repository's build (`prepare`) and its dependencies' code on your machine, as any npm install does. Pin a tag if you want that to hold still.
