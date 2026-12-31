# Method

How Quantara decides whether a forecaster is skilled, and how we check that the method works.
Measured results are in the [README](../README.md).

## The question

A trader made 50,000 on a prediction market. Are they good? Profit cannot say. It grows with bet
size, it rewards backing favourites, and among thousands of traders some will be lucky for months.

## 1. What counts as evidence

The market price is the benchmark. If you buy at 60 cents and the price is fair, you break even on
average. So for each person and each market we compute:

    edge = profit at resolution / shares traded

This is the profit per share relative to the price paid. Under fair prices its expected value is
zero at any odds, so winning a 95% favourite earns almost nothing.

Each market counts once per person, whatever they staked. Bets we drop:

| Dropped | Reason |
|---|---|
| Bets by the market's creator | Creators usually decide the resolution |
| Bets in the last 24 hours | They reward speed after the news, not foresight |
| Markets resolved to a percentage, or cancelled | No clear right answer |
| Redemptions | They swap offsetting shares for cash and carry no information |

## 2. From evidence to a verdict

For everyone with at least 20 resolved markets, spread over at least 8 days:

1. **Average** the edge across markets.
2. **Cluster the standard error by resolution day.** Ten markets settled by one election are closer
   to one piece of evidence than ten.
3. **Moderate the variance.** We blend each person's variance with the population's, worth 10
   degrees of freedom. Without this, a short run of similar wins looks far too certain.
4. **Shrink.** The spread of true skill is estimated from everyone (Paule-Mandel), and each
   person's average is pulled towards the population mean by an amount that depends on how noisy
   their own record is. This gives the ranking.
5. **Correct for testing many people.** Benjamini-Hochberg holds the expected share of false
   "skilled" verdicts to 5%.

"Unproven" means exactly that. It is not a verdict of "unskilled".

## 3. Does it work?

**Known truth.** Tests generate traders whose skill we set, and check that the method finds the
skilled ones and stays quiet when there are none.

**Placebo on real data.** We flip the sign of each person's results at random, day by day. That
keeps real bet sizes, streaks and correlations and removes skill. Any "skilled" verdict that
remains is a false alarm.

**Walk-forward backtest.** At each cutoff date we rank people using only markets already resolved,
take the top 10%, and score the bets they place in the next 60 days. Rankings by profit, return, win
rate and stake go through the same test. Intervals come from resampling whole markets.

**Consensus test.** Every 15 days we record each open market's price and which side scored people
hold, weighted by estimated edge. A logistic model learns how far to move the price, and is scored
on later markets. Its key rival is the same model *without* the skill signal. Beating only the raw
price could mean nothing more than that the price was miscalibrated.

## Limits

- Manifold uses play money. Incentives differ from real-money markets.
- Only binary markets with at least 20 traders are covered.
- Recent cutoffs see only markets that resolved quickly, since the rest are still open.
- Clustering by day misses links between related markets that resolve on different days.
- If someone trades repeatedly in one market, the size of later trades can depend on how the price
  moved, so edge is then only approximately zero on average under fair prices.
- Edge is measured at the price each person got. A follower would trade later, at a worse price, so
  the backtest shows whether skill persists, not what copying someone would earn.
