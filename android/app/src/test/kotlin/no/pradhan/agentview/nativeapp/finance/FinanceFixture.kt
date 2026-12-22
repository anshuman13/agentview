package no.pradhan.agentview.nativeapp.finance

import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.Instant

// Invented money and prices for Finance's pictures, as the server's routes answer.
internal object FinanceFixture {
    val now = Instant.parse("2026-12-22T12:00:00Z").toEpochMilli()
    private val synced = Instant.parse("2026-12-22T07:05:00Z").toEpochMilli()
    private val old = Instant.parse("2026-12-18T07:05:00Z").toEpochMilli()

    private fun snapshot(day: Int, total: Double) =
        NetWorthSnapshot("2026-12-%02d".format(day), 446_000.0, 272_000.0, 1_390_000.0, 372_000.0, total)

    private val history = listOf(
        snapshot(2, 2_461_600.0),
        snapshot(5, 2_464_000.0),
        snapshot(9, 2_463_100.0),
        snapshot(12, 2_468_900.0),
        snapshot(16, 2_467_200.0),
        snapshot(19, 2_474_500.0),
        snapshot(22, 2_480_000.0)
    )

    private val money = PersonalData(
        cash = listOf(
            CashAccount("c1", "Everyday", "Example Bank", 96_000.0, "2026-12-20"),
            CashAccount("c2", "Savings", "Example Bank", 350_000.0, "2026-12-20")
        ),
        mortgage = Mortgage(propertyValue = 2_900_000.0, balance = 1_510_000.0),
        budget = Budget(48_000.0, listOf(BudgetLine("b1", "Home", 21_700.0), BudgetLine("b2", "Food", 14_000.0))),
        pension = Pension(5.0, 372_000.0, "2026-12-01"),
        snapshots = history
    )

    private fun account(id: String, updatedAt: Long, error: SyncError? = null) =
        Account(id, "Shares", "NOK", updatedAt, "ib", error)

    private fun portfolio(account: Account) = FinanceData(
        listOf(account),
        listOf(
            Holding(account.id, "ACME", "Acme Robotics", "NOK", 100.0, 200_000.0, 272_000.0, 272_000.0, "2026-12-22")
        ),
        snapshots = listOf(
            Snapshot(account.id, "2026-12-02", 261_000.0),
            Snapshot(account.id, "2026-12-12", 266_000.0),
            Snapshot(account.id, "2026-12-22", 272_000.0)
        )
    )

    private fun stock(symbol: String, name: String, last: Double, day: Double) =
        WatchEntry(symbol, name, secType = "STK", currency = "USD") to
            Quote(symbol, last, synced, last * day / 100, day)

    private val watched = listOf(
        stock("ACME", "Acme Robotics", 182.4, 1.24),
        stock("BRIK", "Brick and Mortar", 64.15, -0.82),
        stock("CLDY", "Cloudy Skies", 311.9, 0.35),
        stock("DAIS", "Daisy Foods", 27.35, 0.0),
        stock("EVER", "Evergreen Paper", 98.7, -2.1),
        stock("FJRD", "Fjord Ferries", 143.0, 0.91)
    )
    private val market = MarketData(watched.map { it.first }, watched.associate { (e, q) -> e.symbol to q })

    private fun row(key: String, name: String, last: Double?, day: Double?, kind: String = "index") = WorldRow(
        key,
        name,
        key,
        kind,
        currency = "USD",
        status = if (last == null) "unavailable" else "ok",
        reason = "no prices",
        last = last,
        changes = Changes(day = day)
    )

    private fun region(name: String, vararg rows: WorldRow) = WorldSection(rows.toList(), synced, name = name)

    private val world = WorldView(
        macro = region(
            "Macro",
            row("USD.NOK", "USD/NOK", 10.12, 0.2, "fx"),
            row("EUR.NOK", "EUR/NOK", 11.71, -0.1, "fx"),
            row("TNX", "US 10 years", 4.21, 0.4, "rate"),
            row("COIL", "Brent oil", 71.3, -1.2, "commodity")
        ),
        regions = listOf(
            region("US", row("SPX", "S&P 500", 6_904.1, 0.42), row("NDX", "Nasdaq 100", 25_310.7, 0.66)),
            region("Europe", row("SXXP", "STOXX Europe 600", 571.3, -0.18), row("DAX", "DAX", 24_120.5, 0.05)),
            region("Nordics", row("OBX", "OBX", 1_602.9, 0.31)),
            region("Asia", row("N225", "Nikkei 225", 50_110.0, null), row("HSI", "Hang Seng", null, null))
        ),
        companies = region("Companies", row("ACME", "Acme Robotics", 182.4, 1.24, "stock")),
        sectors = region("Sectors", row("XLK", "Technology", 290.1, 0.8, "stock"))
    )

    private fun personal(data: PersonalData) =
        protocolJson.encodeToString(PersonalPage.serializer(), PersonalPage(data, 272_000.0))

    private fun finance(account: Account) =
        protocolJson.encodeToString(FinanceData.serializer(), portfolio(account))

    val answers = mapOf(
        "/api/finance" to finance(account("U0000001", synced)),
        "/api/finance/personal" to personal(money),
        "/api/finance/market" to protocolJson.encodeToString(MarketData.serializer(), market),
        "/api/finance/world" to protocolJson.encodeToString(WorldView.serializer(), world)
    )
    val firstDay = answers + ("/api/finance/personal" to personal(money.copy(snapshots = history.takeLast(1))))
    val failedSync = answers + (
        "/api/finance" to finance(account("U0000001", old, SyncError("The connector did not answer", synced)))
        )
}
