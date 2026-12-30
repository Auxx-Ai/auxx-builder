# Auxx PDF

Open source PDF markup and quantity takeoff for construction drawings. It runs on your own computer, on macOS and Windows.

![Auxx PDF with a floor plan: a measured area, two walls, a callout and the markups list](docs/auxx-pdf.webp)

- **Local.** Your drawings stay on your computer. There is no account and no cloud service.
- **Private.** Nothing about your use is sent anywhere unless you turn it on. An installed app asks GitHub once a day whether there is a new version; you can turn that off in Settings.
- **Works with AI apps you already have.** Claude Desktop, Claude Code, Codex and other apps that support MCP can read and mark up the drawings you have open, if you allow it.

## What it does

**Review**

- Clouds, callouts, shapes, highlights, stamps, signatures, images and snapshots
- A markups list to find, sort and change what you marked
- Compare two revisions, or overlay sheets in different colors
- Reorder, insert, rotate and remove pages
- Name sheets from their title blocks, and turn "see S-201" into a link
- Read scanned pages with OCR, on your computer
- Fill in PDF forms, or make them

**Takeoff**

- Set the scale from a known dimension, with several scales on one sheet
- Lengths, areas, volumes, slopes and counts, with openings subtracted
- Find every copy of a symbol from one example
- Propose rooms and walls from a floor plan
- Split quantities by zone and level, and check them in a workbook
- See the takeoff in 3D

**Projects**

- Keep drawings, revisions and takeoffs of a job together, in folders on your computer

Automatic results such as room detection, symbol search and OCR can be wrong. Check quantities before you rely on them.

## Download

The first release is on its way. Until then, build it from source.

## Build from source

You need Node 22.18 or later and pnpm 10.

```bash
pnpm install
pnpm dev      # the app in development
pnpm test     # unit tests
pnpm build    # the desktop app, into dist/
pnpm start    # open what you built
pnpm package  # an installer for your own computer, into release/
```

## Use it with an AI app

Auxx PDF has a local MCP server. It is off until you turn on **Allow AI agents** in Settings, and it listens only on your own computer. The first time an AI app uses it after you start Auxx PDF, it asks you. The AI app you connect may send what it reads to its own provider; that is between you and that provider.

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

## License

Auxx PDF is free software under the [GNU Affero General Public License v3.0](LICENSE). Works by others that ship with it are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The license covers the code, not the Auxx name and logo: see [TRADEMARKS.md](TRADEMARKS.md).
