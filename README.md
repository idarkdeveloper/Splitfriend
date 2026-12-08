# Splitfriend

A small expense-splitting web app: track shared costs in groups, see who owes whom, and settle up.

## Features

- Groups with any number of members
- Expenses split equally, by exact amounts, by percentages or by shares
- Per-group balances with debt simplification (fewest payments to settle everyone)
- Record payments to settle up; edit or delete expenses
- Overall balance per friend across all groups, plus an activity feed
- Selectable currency; data is saved in the browser (localStorage), no account or server

## Develop

```sh
npm install
npm run dev      # start the dev server
npm test         # unit tests for the splitting and balance logic
npm run build    # type-check and build to dist/
```

Money is handled as integer cents throughout (`src/lib/money.ts`), so splits always add up exactly.
