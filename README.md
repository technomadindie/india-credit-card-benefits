# India Credit Card Benefits

Open, structured data on credit cards issued in India: what they charge, what they give back, which apps and merchants earn more, and where the caps and exclusions are. It comes with a small website to search the cards and compare what a given spend earns on each.

**Use it here: https://technomadindie.github.io/india-credit-card-benefits/**

> **Informational only, not financial advice.** Card terms change often. Check the issuer's current terms before relying on any figure here.

## What is in here

| Path | Contents |
| --- | --- |
| [`data/cards/<issuer>/<card>.json`](data/cards/) | One file per card |
| [`data/vocab/`](data/vocab/) | Shared ids for categories, merchants and issuers |
| [`schema/card.schema.json`](schema/card.schema.json) | JSON Schema every card file must satisfy |
| [`site/`](site/) | Static website (plain HTML, CSS, JavaScript) |
| [`site/engine.js`](site/engine.js) | The reward calculation, shared by the site and the tests |
| [`scripts/`](scripts/) | Validator, site data bundler, local preview server |

Each card records:

- **Fees**: joining and annual fee, waiver threshold, forex markup, interest, late payment slabs
- **Earn rules**: base rate plus every accelerated rate, by category, merchant or app, by payment mode, and by route (issuer portal, voucher store), each with its caps, minimum transaction and conditions
- **Reward value**: what a point or mile is worth by each redemption route
- **Exclusions**: spends that earn nothing, and whether they still count for fee waivers and milestones
- **Spend charges**: fees the issuer adds to particular spends such as rent, wallet loads or large utility bills
- **Milestones, welcome benefits, lounge access** and other benefits
- **Community notes**: what cardholders report on forums about fine print, lesser-known benefits and devaluations, paraphrased and marked as matching or differing from issuer terms
- **Sources** and the date the card was last verified

## Coverage

101 cards from 12 issuers so far (HDFC Bank, SBI Card, ICICI Bank, Axis Bank, Kotak, IDFC FIRST, American Express, IndusInd, HSBC, Standard Chartered, Federal Bank, BOBCARD). HDFC Bank's range is covered most fully (66 cards, including ones closed to new applicants that still have published terms); the other issuers have a starting set. This is not every card in India. See the site's "All cards" page or the [`data/cards/`](data/cards/) folders for the current list. Fields that could not be confirmed from a source are `null` and shown as "not verified".

## Run it locally

Requires Node.js 20 or later.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:4173.

Other commands:

```bash
npm run validate
```

```bash
npm test
```

```bash
npm run check
```

`validate` checks every card against the schema and vocabulary, `test` runs the calculator tests, and `check` runs both and rebuilds the site data.

## How the comparison works

For a purchase (amount, category or merchant, payment mode) the calculator finds, for each card:

1. The most specific earn rule that matches: merchant, then category, then payment mode, then the base rate.
2. Any exclusion that applies. An exclusion wins unless an earn rule names the spend more specifically.
3. The reward after caps. Period caps are applied as if the purchase were the only spend in that period.
4. Any issuer fee on that kind of spend, which is subtracted.
5. For spend abroad, the card's foreign currency markup plus GST, which is also subtracted. For UPI, cards that cannot be linked to UPI are shown as unusable.

Points and miles are converted to rupees with one stated redemption value per card. Portal and voucher routes are shown as alternatives and can optionally be used for ranking. Annual fees, milestones and welcome benefits are not part of the per-spend figure.

## Known limits

- Earn rates that depend on how much you have already spent (annual spend slabs, caps defined as a multiple of other rewards, earning limited to the credit limit) are recorded as conditions on the card page, not calculated.
- Point values are not strictly comparable between cards. Each card uses one stated redemption route, and premium travel cards are valued at their travel-portal rate, which is higher than what the same points fetch as statement credit. The result row shows the value used.
- Choosing a general category also checks each card's merchant-specific rates inside it and ranks on the best one, labelled "only at". Open the row to see what the card earns elsewhere in that category.
- Categories are broader than the merchant category codes issuers use, so a category match can over- or under-state a narrow term. The card page carries the detail.
- Where an issuer's own documents disagree, the most recently dated one is followed and the conflict is noted on the card.
- Community notes come from forums that could be read normally (mainly DesiDime and CardExpert comments). Reddit and TechnoFino block automated reading and are not covered yet; contributions from people who read those threads are welcome.

## Contributing

Corrections and new cards are welcome, and you do not need to write code to help.

- **Spotted a wrong or outdated figure?** [Report it](https://github.com/technomadindie/india-credit-card-benefits/issues/new?template=correction.yml) with a link to the issuer page that shows the right one.
- **Want a card added?** [Request it](https://github.com/technomadindie/india-credit-card-benefits/issues/new?template=new-card.yml) with links to its product page and terms.
- **Want to edit the data yourself?** Each card is one JSON file. Fork the repo, change or add a file under [`data/cards/`](data/cards/), run `npm run check`, and open a pull request.

[CONTRIBUTING.md](CONTRIBUTING.md) has the step-by-step guide and explains every field. The short version is that every figure needs a source and unknowns stay `null`.

## Licence

Code is under the [MIT licence](LICENSE). Data in `data/` is under [CC BY 4.0](LICENSE-DATA). Card names and trademarks belong to their owners; this project is not affiliated with any issuer.
