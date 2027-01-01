# Methodology

## Data

The source is AMFI's NAV history: the last price in each month for every open-ended equity plan since
April 2006. Files list plans that have since closed, so the study is not limited to survivors.

- **Growth plans only.** A dividend plan's price drops when it pays out, so its price is not its return.
  AMFI does not label the option for many closed plans. Dropping those would remove the dead funds that
  matter most, so the option is read from the plan's full name in the public mfapi.in index. 54 plans
  that stay ambiguous are left out and counted.
- **Gaps stay gaps.** A return is only computed between neighbouring calendar months, and the build stops
  if any month's file is missing.
- **Splits and errors.** A month more than 30 points away from the typical fund in its category is removed.
- **Twin check.** A fund's two plans hold the same shares, so their monthly returns can differ only by a
  sliver. A month that differs by over 0.5 points is removed from both. A Direct plan that does so more
  than three times is mislabelled at source and is not used. Two funds fail this check.

## Commission

For each fund, the compounded yearly gap between the Direct and Regular plans over the latest 36 months in
which both have a return, with at least 12. This is a measurement, not a model. It covers everything
charged to one plan and not the other, which in practice is distributor commission.

**Is it steady enough to plan on?** Across 356 funds, commission over the last 36 months was compared with the 36
months before. Half moved by less than 0.14 points and nine in ten by less than 0.43. The typical fund went
from 1.21% to 1.11%, so a plan built on today's figure is more likely to overstate the saving than understate it.

Rupee projections apply that gap to a growth rate the reader chooses. They are arithmetic, not forecasts.

## The switch plan

**The question.** Given what someone holds, how many units of each Regular plan should move to Direct on
each date, so that the most is left after all tax when they need the money?

**Dates.** Today, and each 1 April until the tax year in which everything is sold. A new tax-free allowance
starts on 1 April, so that is when waiting pays off. Units that turn long-term in between wait for the next
1 April, which costs them a few months of commission.

**Growth.** One rate for every fund, chosen by the reader. Regular units grow by that rate less the fund's
measured commission. Differences between managers are not forecast, because the evidence below says they
cannot be.

**Tax rules used** (checked on 31 December 2026, for tax year 2026-27):

| Rule | Value |
|---|---|
| Long-term gains, on units held over a year | 12.5% above ₹1.25 lakh a year for each person |
| Short-term gains | 20% |
| Cess | 4% on top of either |
| Units bought before 1 February 2018 | Cost is the higher of what was paid and the 31 January 2018 price, capped at the sale price |
| Order of sale | Oldest units in the folio first |
| ELSS | Each purchase locked for three years |
| Losses | A short-term loss reduces long-term gains, never the other way round |
| Exit load | None between two plans of one fund (SEBI Master Circular, 20 March 2026, clause 11.7.3) |

Tax on a switch is paid out of the investment, so every plan is compared on the same money. The new Direct
units are taxed too, at the end.

**Search.** Units leave oldest first, so a plan is one cut-off per fund per date. The planner sets a tax
budget for each date and fills it with the runs of units that stop the most commission per rupee of tax. It
then moves one date's budget at a time until nothing improves.

**One restriction.** A switch that costs no tax is never put off. Without this the best plan on paper can be
to stay in Regular for years and book tax-free gains later. That is no reason to wait, because the same can
be done with Direct units.

**What is suggested.** The plan that ends highest is not always the one suggested. Tax now is certain and
growth is not, so extra tax has to leave at least half its amount more at the end. Every choice stays
selectable.

**Checks.** `tests/planner_reference.py` finds the exact best plan as a mixed-integer programme. It shares no
code with the planner, and is itself checked against a brute-force search. On 200 random portfolios the
planner reaches 99.8% of the possible benefit, comes within 0.1% of the exact best on 178 and never exceeds
it. The portfolios are made up, with one to three funds, one to five purchases each and one to eight years
to go. This checks the arithmetic and the search. It cannot catch a tax rule that both programs were given
wrongly, so the table above is the part to check after every Budget.

## Reading a statement

Words are placed by their position on the page, because the text order inside these PDFs is not the reading
order. Units are added up from the opening balance and compared with the balance printed on each row and at
the end. A fund that does not add up, starts part-way through its history, or holds units from a merger, gift
or inheritance is listed with the reason and left out of the plan, because its cost is unknown.

On the sample statement all 394 rows match the open-source parser
[casparser](https://github.com/codereverser/casparser).

## Beating the index

Comparing a mid-cap fund with the Nifty 50 measures the mid-cap market, not the manager. Each fund is
therefore matched to the long-only mix of index funds and cash that tracks it most closely (Sharpe's
returns-based style analysis). Both sides are demeaned first, so steady outperformance cannot be hidden by
tilting the mix. The yardsticks are real funds, so their own costs are included:

| Segment | Fund used |
|---|---|
| Nifty 50 | UTI Nifty 50 Index Fund |
| Nifty Next 50 | ICICI Prudential Nifty Next 50 Index Fund (from 2010) |
| Nifty Midcap 100 | Motilal Oswal Nifty Midcap 100 ETF (from 2011) |
| Nifty Smallcap 250 | Motilal Oswal Nifty Smallcap 250 Index Fund (from 2019) |
| Cash | HDFC Liquid Fund, with UTI Liquid Fund for months it changed its unit size |

When a new index fund becomes available the mix is refitted, so each period is judged against what could
have been bought at the time.

## Skill or luck

1. **Edge** is the average monthly return above the mix, per year.
2. **Uncertainty** uses Newey-West standard errors with three lags, moderated towards the typical fund's
   variance (10 prior degrees of freedom), so a short calm run does not look certain.
3. **Many tests.** With over 300 funds, some look skilled by chance. Benjamini-Hochberg keeps the expected
   share of false discoveries at 5%.
4. **Luck test.** Each fund's average edge is removed and its history replayed 200 times in three-month
   blocks, using the same months for every fund because managers who hold the same shares get lucky
   together. The method then finds 0.1 skilled funds on average.

5. **What it misses.** One fund in ten is given a true edge inside those same luck-only histories. The method
   finds 14% of managers who are 3% a year ahead, 58% at 5% and 90% at 8%. About 4% of those it names are wrong,
   within the 5% it promises.

So "0 of 331 Regular plans" means none could be shown to have skill, not that none has it. Before the
false-discovery step, 30 Regular plans have a t-statistic above 2 where luck alone gives about 6. Some are
probably skilled, and the data cannot say which.

The average across funds is tested as a single series, because funds share a market and are not
independent results.

## Picking funds by their past

At the end of each year from 2009 to 2024, funds with 36 months of history are ranked within their
category, and the top fifth is held for twelve months. Only earlier returns are used. If a fund closes, its
category's average is earned from then on. Whole years are the unit, because funds
in one year share a market. With only 16 of them, ranges use Student's t, since resampling gives ranges that
are too narrow. They are widened (Bonferroni) so that all four strategies hold together at 95%.

## Checks before publishing

A build is published only if it passes every check in `src/quantara/analytics/gates.py`. Otherwise the last good
snapshot stays live. The checks cover the number of plans from month to month, how many returns were removed,
commissions against SEBI's base limit on charges, the luck test, and changes since the last build. Commission is
also worked out a second way, from four prices per fund instead of 36 monthly returns. All 409 funds with
prices at both ends agree to 0.01 points.

`quantara verify` rebuilds from the raw files and compares a hash of every published value. `quantara audit`
downloads random past months again. On 31 December 2026, 18 of 44,581 prices in five months had been changed by
the source since they were first downloaded, so its history is not fixed. Stored files are kept as they were,
because published numbers rest on them.

## Limits

- **The skill count is fragile.** Reasonable changes move the number of proven Direct plans between 1 and
  49. With returns since 2016 only, it is 1. Treat a verdict as a lead to check, not a fact.
- **Small caps before 2019** are compared with mid caps, because no small-cap index fund existed. That can
  flatter or hurt small-cap managers.
- **Categories are as last filed.** SEBI redefined them in 2018, so a fund's peer group in earlier years is
  partly hindsight.
- **Sector funds get a commission but no verdict.** A broad mix is no fair yardstick for one industry.
- **Before tax.** The backtest ignores exit loads and capital gains tax, which would hurt a strategy that
  switches every year.
- **The switch plan assumes steady growth.** Real markets move, which changes the gains and so the units that
  fit in each allowance. Only the first step should be acted on. The rest shows the direction, and a new
  statement next April gives the next step.
- **Tax law changes.** Budgets are presented on 1 February. A change to the rates or the allowance changes the
  plan. Surcharge on incomes above ₹50 lakh is not included.
- **Gains outside the statement** use the same allowance. The page asks for them, but cannot see them.
- **Month-end prices.** Nothing here sees what happens within a month.
- **Mixes are fitted in hindsight.** The weights describe a fund's whole period, except in the backtest,
  where they use only the past.

## References

- W. Sharpe (1992), *Asset Allocation: Management Style and Performance Measurement*
- L. Barras, O. Scaillet, R. Wermers (2010), *False Discoveries in Mutual Fund Performance*
- E. Fama, K. French (2010), *Luck versus Skill in the Cross-Section of Mutual Fund Returns*
- Y. Benjamini, Y. Hochberg (1995), *Controlling the False Discovery Rate*
- W. Newey, K. West (1987), *A Simple, Positive Semi-definite Covariance Matrix*
