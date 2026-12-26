# Tools

## Travel

Travel is a page for trips, work or leisure. It opens on the current trip, else the next one, and Back shows the list:
current first, then upcoming, then undated, with past trips folded under Archived ("Show N past trips" on the phone). Mekk keeps them on the server Mac
in `~/.mekk/travel` (`travel.json` and `files/`); a deleted trip's or receipt's files go to `trash/` for 7 days.

- **A trip** has its itinerary, one group per day with the next timed item marked, a Checklist, Receipts and Notes. A tick
  flips one item (`POST /api/travel/check`), so items the travel tool added meanwhile stay. On the desktop a trip under
  way starts at today, with the days that are over folded under Earlier days. The rows of the Checklist, Receipts and
  Notes say what is in them ("4 of 9 done", "852 EUR", the first line), and a click on a booking code copies it
- **Find in calendar** sends Mordin's events from 30 days back to 120 ahead to Claude (Sonnet, work account, no tools),
  which groups flights, trains, hotels and events away from home into trips. A found trip follows the calendar on the next
  Find until you edit it, and a deleted one is not found again (`mergeTrips` in `shared/travel/travel.ts`,
  `POST /api/travel/scan`)
- **Ask the agent** sends a pre-trip brief to a new chat: getting to the airport, packing and weather, open items. It uses the
  Home address, and what is settled is written back with `mcp__agentview__travel`
- **Receipts** are read by Claude (Haiku, work account, no tools, up to 90 s) for merchant, amount, currency, date and
  category; a field you typed meanwhile wins, and an amount without a currency is NOK. On the phone a line
  under such a field says what was read, with Use this. A receipt added from the list is
  filed under the trip whose dates include it, else the current one, else the nearest. A read still pending after 5
  minutes shows as failed

On the desktop, notes that the server does not have yet are kept over a restart, the trip's Notes row then says "Not saved
yet", and notes changed elsewhere are not written over ([the rule](hub.md#mordin)).

Both clients have New trip, Edit, Delete (asks first), Home address and Copy summary. The desktop page
(`desktop/app/src/travel/`) shows receipts but cannot open, add or edit them, and has no plan item editing or CSV export.
The phone adds receipts with Take photo (Google's document scanner, else the camera), Choose photo or Add file, scaled to
2048px, edits them and plan items in sheets, and exports the receipts as CSV. A trip's + adds a plan item or a receipt, and
its menu has Ask the agent, Edit, Home address, Copy summary, the export and Delete. The forms pick days, times and the kind
of an item from a row. Deleting an item or a receipt asks first.

Routes are `/api/travel*` (`server/src/http/travelRoutes.ts`); the shared cases are in `shared/fixtures/travel.json`.

## Finance

Finance shows the world's markets and the Interactive Brokers portfolio in NOK. Mekk only reads: nothing on the page
or in the `finance` tool places, drafts or changes an order. The tabs on the desktop are Overview, Portfolio, Watchlist and Markets, and the last one used
opens again. Escape and the arrow at the top of a page behind a tab return to the place the tab was at. On the phone the tabs are Overview,
Portfolio and Markets.

**The eye** (Hide amounts, Show amounts) hides every personal number on that device: hidden, the page leaves out totals, holdings, transactions,
positions and your trade marks, and Ask the agent sends a markets prompt without them. Overview, each page behind it, and
Portfolio are then one row with Show. Market data is never hidden. A new device starts hidden. On the phone amounts are hidden each time Finance
opens, and showing them lasts until you leave Finance or the app goes to the background. The `finance` agent tool is not affected.

**Markets** starts on the desktop with a line per region (US, Europe, Nordics, Asia, Other): its best and worst index today
(one index alone stands under Worst today when it fell, else under Best today).
A click opens the region's indexes under the lines, another click closes them. Then come Macro, with USD/NOK and EUR/NOK first, and
folded Biggest companies (heatmap or table), Movers (top 5 up and down of the latest session) and US sectors. Every table has
Today, 1M, YTD and 1Y; a narrow window leaves out 1M and 1Y. A heading names the day ("22 Dec", "Best 22 Dec") when
the newest price under it is not from today, and an older price in the table has its own day under the change. This also
holds for the holdings and the Watchlist. The page ends with the newest "as of", unless a
failed sync gives the time at the top; a section names its own when it is over an hour from that. An index IB has no
data for falls back to its proxy ETF ("via EWZ (ETF)");
an instrument with neither is named under "No data" with the reason, never with a number from elsewhere. Market cap is
shares outstanding times last times the USD rate. The headings of the companies' and the sectors' table sort them.

**An instrument** opens its own page with a price chart, key numbers, and for stocks and ETFs your buys and sells, earnings
and options (the regular monthly expiry nearest 91 days out). On the desktop it starts with the price, the change since the
last close (named by its day when the price is not from today) and the period's change. Pointing at a triangle names the
trade, "Bought 10 at 128,40"; several buys between two closes are one, at their average price. 5Y and 10Y have a Log button,
remembered for each symbol. Compare, beside the periods, puts S&P 500 or Nasdaq 100 next to the stock as on Portfolio: both
lines and the change at the top count from the first day both have ("since 23 Dec 2019" when the index starts later than the
period), and Log is away meanwhile. The choice stays from stock to stock until the app quits. Rates, the two indexes and
their funds have no Compare, nor has any stock while your finances are hidden.
Below stand My position while you hold it, the key numbers with the 52-week range as a bar, earnings, and options, folded;
open, a stock on the watchlist has Refresh options, which reads them from IB in up to 2 minutes while you do something else.
A number that is not known is left out on the desktop, as is a change that starts before the stored history; the phone
shows "-". The VIX page shows the term structure.

**Portfolio** starts with the total in NOK, its change over the period and Today, then the value line with the periods 1M,
3M, YTD, 1Y and All. A period longer than the data shows all there is and says "since 3 Mar". The percentage is IB's
time-weighted return where it covers the period, else the plain change, in which deposits count as gain; its tooltip says
which. Today counts the holdings with a price of today, or of the newest day there is, which it then names, and
is left out when a failed sync left the total older than the prices. Under it is the gain
since purchase, over the holdings with a known cost. "Line to 19 Dec" beside the period means the line ends before today and
more than 1% from the total. Compare puts S&P 500 (SPY) or Nasdaq 100 (QQQ) beside the portfolio, both in percent from the
first day they share.

Under the chart are the holdings, the largest first: click a heading to sort by it, again to turn the order around, and a
holding to open its stock page. The tooltip of a value in another currency has the price in that currency. A narrow window leaves out the 3-month line and Gain. With two accounts a filter stands
above the table. From four holdings on, Allocation splits the value by holding, sector (when at least half of it has one),
currency or account; with fewer, one line names the currencies. Below that are Returns, Transactions with filters, Dividends
and fees, and Accounts, which is marked only when one is late without a failed sync.

Returns shows the portfolio, S&P 500 (SPY) and Nasdaq 100 (QQQ) in percent from the same first day; the portfolio line uses
IB's time-weighted returns where they cover the range, so deposits are not gains. Under it are what was realised this year
and in all years (sells against the average cost, fees included), the unrealised gain, the largest drop of the period with its
days and how far below its peak the portfolio is now, and the tax estimate: net unrealised gain (at least 0) x 0.22 x 1.72, which ignores ASK and the shielding deduction. A number that
is not known, such as a realised gain without any sell, is left out and never shown as 0. Gain per
holding has losses to the left and gains to the right of one line; folded, it keeps the seven largest of both together.
Point at a chart, or click it and use Left and Right (with Shift a week), to read a day's value above it.

Transactions has a card per day, the newest first, with 25 rows or a little more before Show all, since no day is cut. The
search looks in names and symbols, and the filter button holds one type and one account; what they find shows in full. A
row opens the page of a stock you hold or watch. Currency exchanges show only with the filter Exchange, and do not count as the
latest transaction. The row on Portfolio that opens the page names the last buy or sell with its day, or without one the day
of the latest transaction. Without a buy or sell the page says since which day none is known, with Add statement.

Dividends and fees has a bar per year for the last six, with the year's dividends over it and "-" where none are known; point at a
year for its tax, fees and interest. The daily sync has no dividends: without a statement the page says so and lists the fees. Under it is what every holding paid in all years.

**Watchlist** lives only in Mekk. It holds every current holding, which cannot be removed, plus symbols you add. On the
desktop its headings sort like those of the holdings, From high being the distance from the 52-week high; a narrow window
leaves that and the 3-month line out. While the amounts show, a held row says "Held" and All or Held beside the field narrows the
list to those. Two listings of one company stay two rows, each with its exchange. The cross on hover, or a right click, removes a symbol. The field above the list (⌘F) narrows it
while you type, and Enter searches Interactive Brokers, which can take 2 minutes: Cancel or Escape gives it up, and it goes on while
you are on another page. A click on what IB found adds it, and its prices load in the background.

**My finances** is your own snapshot: Income, Cash, Mortgage, Budget, Pension and Net worth. The phone shows it as one
list, the desktop as Overview. A net worth snapshot is stored at most once per day. Payslips are SD Worx text files or password-protected PDFs read in memory; the password is used for
that one call and never stored. A re-import replaces a month unless it was edited by hand. These numbers never go into Ask
Claude prompts.

**Overview** is the desktop's first tab. It starts with net worth and its change, the line from the stored days up to today
with 1M, 3M, 1Y and All, and one bar of Home (value minus loan), Cash, Investments and Pension. Their rows give the amount,
share and change over the period, which a small heading names, and follow the day you point at. A row opens its page. A
part without data says "Add" and is left out of the line, which starts on the first day that has all the others. "Add" opens its page with the form. Investments opens Portfolio on Overview's period; opened by its tab, Portfolio has its own again. Income says where to
add payslips. When money was paid in or taken out during the period, Investments says how much of its change that is, "20 000
deposited, 4 300 gain". The line is left out when the split may be wrong: an amount has no value in NOK, an account's
transactions begin after the period does, or the money paid in differs by over 1% from what the holdings were bought for,
since cash at the broker does not count as Investments. The daily sync reads no deposits; they come with an activity statement.

Under them come at most three facts, and nothing when there is none (`worth_a_look` in `finance/personal/rules.rs`), in this order:
a failed sync with how old the numbers are, a balance older than 45 days, a balance dated in the future, a holding above
40% of the portfolio, cash for less than 3 months of outgoings, and earnings of a held stock within 14 days. Each opens the
place it is about. Each month splits the income into interest, principal, other outgoings and what is left, and opens
Budget. Income gives the newest year's net, compared with the year before only when both know the same months.

- **Home**: equity, loan, value and the loan to value, the monthly payment, and the loan down to 0 with the interest still to
  pay. What if adds an extra payment each month or changes the rate, and shows the new line, payment, end and interest saved.
  A new rate changes the payment and keeps the term; an extra payment ends the loan sooner. Nothing of it is stored
- **Cash**: the total, the months of outgoings it covers, and the accounts, the largest first
- **Income**: net in front of gross for the last 12 months, then each year's gross, tax, net and tax rate. A year from an
  annual statement has no net unless its 12 payslips are there
- **Budget**: the month, then the outgoings, the largest first, with their share of the income
- **Pension**: the balance with its date, and the employer's rate

Edit on Home, Budget and Pension, and Add account on Cash, open a form in place of the page, only while the amounts show; a cash
account opens its own form, whose menu has Remove. It asks first, with Cancel as the main button, as the phone does for an account and a payslip. Enter or Save sends it, Escape or Cancel gives it up. In
kroner, here, in What if and in the phone's forms, a point before exactly three digits separates thousands: "2.500" and
"1.234,50" are 2 500 and 1 234,50, while "2.5" and "1234.50" are decimals and "1234.500" is refused
(`shared/fixtures/amounts.json`). In a rate and in years a point is always a decimal. Dates are YYYY-MM-DD. Typing over an amount sets its date to today
(on the phone a line says so), and a date you typed yourself stays (`shared/fixtures/amount-day.json`). A refused save says why above the buttons and keeps what was typed, as does leaving the page;
quitting the app drops it. Payslips are added on the phone or by an agent in a chat.

The desktop page (`desktop/app/src/finance/`) refetches every 5 s while a sync runs, asks again for a stock without prices at
most 6 times, and keeps the eye, tab, region, the symbols with Log and the folds in `gpui-finance.json`. When a reload fails,
the older data stays under one line with the error and Retry; a first load that fails shows the same line. The phone's search can also open a hit
that is not on the watchlist, and its page shows while its history loads.

**A failed sync** is said on the desktop in one line, on the page whose numbers are old because of it: Portfolio for an account,
Watchlist for the quotes, Markets for a region. "IB is not connected. Prices from 21 Dec 22:41" has the time of the last good
data, the tooltip says why, and Sync now tries again. Overview's line opens that page, and Accounts says it once above the
accounts with what helps; an account that failed for another reason says that on its own row.

**On the phone** Finance opens on Overview: the net worth, how far it moved since the first stored day, its line, and the
four parts (Home, Cash, Investments, Pension) as one bar with a row each, then what is Left over this month. The line ends
in today's number, and with no earlier day there is no change and no line yet. A part's row opens its page, Investments
opens Portfolio, and Left over opens the budget, with Pay under it. A failed IB sync is a red line on Investments, with the
day its number is from. Hidden, Overview and Portfolio keep their shape with dots for the numbers and one Show button; Hide
amounts is in the More menu, and with amounts hidden the phone does not ask for `/api/finance/personal`. Markets has the
first five rows of the watchlist, the first index of each region and three macro numbers, each with the rest one tap away,
then Biggest companies, Movers and US sectors as pages. The Watchlist page sorts, adds and removes. A link with
`view=watchlist` opens Markets, and `view=personal` opens Overview.


### Syncs

- **Accounts**: once a day (the first 5-minute tick after 07:00, at most once per 10 minutes, also on Sync now) the mini
  runs one Agent SDK query on the personal account with only the IB connector's read tools allowed (`IB_READ_TOOLS`,
  `server/src/agent/claude/sync/ibSync.ts`). A failure keeps the old data and records the error on the account
- **Older history** comes from IB activity statement CSVs, added with Add IB statement in the header's … menu (several at a
  time, 20 MB each) and posted to `/api/finance/upload`. Each transaction has a stable
  key, so repeated uploads and syncs add no duplicates (`mergeImport`). A statement never lowers a synced total: the synced
  holdings of the same day stay, and so do they when the newer holdings in the file are worth less or a currency has no rate.
  Holdings in another currency count with the rate in the file, else the stored USD or EUR close of that day (`nokRate.ts`).
  The answer says whether the total changed, by how much and why. A sync that runs before any account number is known
  saves under "IB"; the next import with a number moves all of that to the real account (`shared/finance/ibAccount.ts`)
- **Market**: on weekdays after 22:30 local, quotes, missing closes and earnings (at most once per 7 days per symbol)
  (`marketSync.ts`). Every IB query waits up to 60 s for the connector, aborts after 2 minutes and takes its numbers from
  the tool results, not from the model's reply
- **World** (`worldSync.ts`) resolves the universe (`WORLD_UNIVERSE` in `shared/finance/world.ts`), then syncs each region
  30 minutes after its close, on its trading days (`regionDue`). A failure retries at most twice that day. With no region
  due it backfills up to 12 instruments: two years daily and weekly bars back to 10 years

Chats read the data with `mcp__agentview__finance` (`summary`, `holdings`, `transactions`, `watchlist`, `stock`, `history`,
`market`, `markets`, `search`, `personal`) and add to it with `import`, `add_transactions`, `set_holdings`, `set_cash`,
`set_mortgage`, `set_budget`, `set_pension` and `import_payslips`.

Everything is stored on the mini in `~/.mekk/finance` and goes into its backups. On a Mac without Mordin the server
forwards `/api/finance*` and the tool's calls to the mini (Mordin's host on :7777, or `financeUrl` in settings.json), and
the page shows "Mini not reachable" when it cannot. Routes are in `server/src/http/financeRoutes.ts`, stores in
`server/src/integrations/finance/`, shared logic in `shared/finance/` with `finance.json`, `market.json`, `world.json`,
`money.json` and `personal.json` in `shared/fixtures`. Tests, fixtures and the stub hold made-up values only. Charts follow
the Charts section of the [design system](../design-system.md).

## Sketches

`/sketch <what>` (Claude and Codex chats; with no text it sketches the screen being discussed) asks the agent for one
self-contained HTML mockup in `.mekk/sketches/<name>.html`: inline CSS, no scripts, no external URLs, both themes under
`html[data-theme]`, working at 390px and 1280px.

The Sketches page lists the `.html` files directly in that folder of the open chat, newest first, with a search, Rename and
Delete, which asks first (on the phone with a long press, beside Download). The desktop groups them by Today, This week and Earlier. An opened sketch has Desktop or Phone
width and Light or Dark. It runs without scripts or access to the app: each client adds a policy that blocks every load but inline styles and data images
(`shared/fixtures/sketch-doc.json`; names and search in `sketch-rename.json` and `sketch-filter.json`). A file that is gone
or over 1 MB is not shown and the page says so (`sketch-problem.json`).

A sketch the chat's agent opens with `open_file` shows in the chat as itself: the title of its page, or its file name
without one (`sketch-title.json`), over a picture of it at desktop width in the app's theme, in the frame of a sketch on
the Board. A click opens it large. Which paths count as a sketch is in `sketch-path.json`; other files keep their card.

- **Desktop** (`desktop/app/src/sketches/`): the preview is the app's only web view, hidden while another page or the
  palette shows. A sketch the chat opens with the `open_file` tool shows here. Its back arrow and Escape go to
  the place before it, such as the chat or the list
- **Phone**: a WebView with JavaScript, network and file access off. A chat shows a card for a sketch it wrote and the top of one it opened (`SketchOpened.kt`); a
  tap on either, or on a sketch's path in a reply, opens the preview, and Back returns to the same place in the chat. The menu
  has Desktop width, light or dark, and the copy items

The routes are `GET /api/sketches`, `POST /api/sketches/rename?name=&to=` and `DELETE /api/sketches?name=`
(`server/src/workspace/files.ts`); they act only on regular files, never symlinks or folders.

## Diagrams

`/diagram <what>` (Claude and Codex chats) asks for one Mermaid flowchart of at most about 15 nodes and one line on what it
shows (`diagramPrompt` in `shared/text/diagram.ts`).

On the phone a closed mermaid block shows as a card with a summary of its first three nodes
(`shared/fixtures/diagram-summary.json`), Copy and Source. A tap opens a full-screen viewer with pinch zoom on the server's
`/diagram.html` (`server/src/http/diagram/`). The server bundles that page's script with Mermaid on the first request and
keeps it in memory; `window.render(src, dark)` renders one diagram in the given theme, or the error's first line. The page's
policy allows no connections or frames.

The desktop app shows a mermaid block as code. No client can edit a diagram.

## Ask

Apps on this Mac (first Novel Reader) can run one read-only Claude query on the user's plan with `POST
http://127.0.0.1:7791/api/ask`. The server on :7777 starts a separate listener for it after it binds, on `127.0.0.1`
only and on `ask.port` from `~/.mekk/settings.json` (default 7791, 0 turns it off; a dev server on another port
never starts it). A taken port logs `ask: port <n> in use, ask endpoint off` and the server runs on. The listener serves
only this path: any other path is 404 and another method is 405, both `{ "error" }`.

At start the server creates `~/.mekk/ask-token` when missing (32 random bytes as hex, mode 600) and tightens a
wider mode to 600; it rereads the file when it changes, so a new token works without a restart. Each request must come
from loopback with `Host: 127.0.0.1:<port>` or `localhost:<port>` and no `Origin` header (else 403), then carry
`Authorization: Bearer <token>` (else 401).

The body is `{ "prompt": string (1 to 200,000 chars), "webSearch": boolean, "schema"?: JSON schema, "timeoutSec"?:
1 to 300 (default 120) }`; unknown fields are ignored and a bad field, a body that is not JSON or a schema zod cannot
read is 400 naming the field. An optional `X-Ask-Caller` header (`[a-z0-9-]{1,40}`, else `unknown`) names the caller.
The query runs on the account a new personal chat would use, with `ask.model` (default `haiku`), no chat, no session
files, no MCP servers and no Mekk tools; its only tools are WebSearch and WebFetch when `webSearch` is true. With
a `schema` the SDK returns structured output, which is checked against the schema again.

Replies: 200 `{ "text", "json" }` (`json` is the checked structured output, else null), or `{ "error" }` with 400,
401, 403, 429 (2 asks already running, `ask.perHour` accepted asks in the last 60 minutes (default 60), or the account
at its usage limit), 504 (no answer within `timeoutSec`; the query is aborted) or 500 (the query failed or its output
did not match the schema). Limits are in memory and reset with the server. Each call writes one `ask` log line
(caller, status, ms, model, input and output tokens) and its tokens go to `usage.db` as chat `ask:<caller>`, so they
show on the Usage page. Code: `server/src/ask/` (token, limits, handler, listener) and `server/src/agent/ask.ts`.

```sh
curl -s http://127.0.0.1:7791/api/ask \
  -H "Authorization: Bearer $(cat ~/.mekk/ask-token)" \
  -H 'X-Ask-Caller: novel-reader' -H 'Content-Type: application/json' \
  -d '{"prompt":"Name one Norwegian novel.","webSearch":false,"schema":{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}}'
```
