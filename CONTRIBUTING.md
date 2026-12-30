# Contributing to Auxx PDF

Thank you for helping. This page says how to report a problem, propose a change and get it merged.

## Report a problem

Open an issue with what you did, what you expected and what happened, plus your operating system and the app's version. A PDF that shows the problem helps a lot, but **only attach drawings you may share publicly**. Report security problems privately: see [SECURITY.md](SECURITY.md).

## Propose a change

- For a small fix, open a pull request.
- For a new feature or a larger change, open an issue first, so nobody builds something we cannot merge.
- Keep one change per pull request, and say how you checked it.
- Add a test for real logic: geometry, commands, saved data, or a bug you fixed.
- Write text in the app in American English.

Run these before you open the pull request:

```bash
pnpm typecheck
pnpm test
pnpm format
```

## How your change gets in

This repository is published from Auxx's internal one, where the same code is developed. We review your pull request here, apply it there, and it comes back with the next update. You stay credited as the author. The pull request may show as closed rather than merged; we will say so when the change is in.

## Contributor agreement

We ask every contributor to accept the [contributor agreement](CLA.md) once. You keep the copyright to your work. The agreement lets us ship it in Auxx PDF and also in Auxx's other products, which are not all open source.
