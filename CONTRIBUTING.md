# Contributing

Thanks for helping keep this accurate. Card terms in India change often, so corrections are as valuable as new cards.

## Ways to help

- **Report a wrong or outdated figure.** Open a [correction issue](https://github.com/technomadindie/india-credit-card-benefits/issues/new?template=correction.yml) with the card, what should change, and a link to the issuer page that shows it. No code needed.
- **Request a card.** Open a [new card issue](https://github.com/technomadindie/india-credit-card-benefits/issues/new?template=new-card.yml) with links to its product page and terms.
- **Edit the data yourself.** Follow the steps below.
- **Improve the site or calculator.** See [Code](#code).

## Making a change, step by step

1. Fork the repository on GitHub and clone your fork.
2. Install and start the local preview (Node.js 20 or later):

   ```bash
   npm install
   ```

   ```bash
   npm run dev
   ```

3. Create a branch, then edit or add a file under `data/cards/<issuer-id>/`. Copying an existing card from the same issuer is the easiest start.
4. Restart `npm run dev` to see your change at http://localhost:4173, and try a few purchases on the compare page to confirm the card behaves as its terms say.
5. Run the checks. They must report 0 errors and 0 warnings:

   ```bash
   npm run check
   ```

6. Commit, push to your fork, and open a pull request. The template asks for your sources; the same checks run automatically on the pull request.

For a one-line fix you can also use the pencil icon on the file's page on GitHub, which forks and opens the pull request for you.

## Ground rules for data

1. **Every figure comes from a page you actually read.** Prefer the issuer's product page, T&C and MITC documents. Third-party sites (blogs, aggregators) are acceptable only as a secondary source, marked `"kind": "third_party"`.
2. **Unknown is `null`, never a guess.** If you could not confirm a fee, cap or rate, leave it `null`. A gap is better than a wrong number.
3. **List your sources.** Each card has a `sources` array; rules, exclusions and charges can point at one with `"source": <index>`. Set `last_verified` to the date you checked.
4. **Write in your own words.** Record facts as structured fields and short labels. Do not paste paragraphs from issuer documents.
5. **Use the shared vocabulary.** Categories and merchants must be ids from [`data/vocab/`](data/vocab/). If one is missing, add it there in the same pull request.

## Adding or updating a card

1. Create or edit `data/cards/<issuer-id>/<card-id>.json`. The file name must equal the card's `id`, and the folder must equal its `issuer`.
2. Follow [`schema/card.schema.json`](schema/card.schema.json). Existing cards are the best examples.
3. Run the checks:

   ```bash
   npm install
   ```

   ```bash
   npm run check
   ```

4. Open a pull request. Say what changed and link the page that shows it.

## How the fields work

### Earn rules

`earn_rules` describe how spend earns rewards. Each rule has a `match` (what spend it covers), a `rate`, and optional `caps` and conditions.

- **Base rule**: exactly one rule should have `"match": { "all_spend": true }` with no `modes` or `via`. That is the rate for everything not covered elsewhere.
- **Specific rules** list `merchants` and/or `categories`. A spend matches if its merchant is listed *or* its category is listed.
- **`modes`** narrows a rule to `online`, `offline`, `upi` or `international` spend.
- **`via`** marks a rule that only applies when buying through a portal or app (for example an issuer's travel portal or a voucher store) rather than paying the merchant directly.
- **`rate`** is either `{ "type": "percent", "pct": 5 }` or `{ "type": "per_spend", "units": 4, "per_inr": 150 }` (4 points per ₹150).
- **`includes_base`**: leave out (or `true`) when the rate is the total earn. Set `false` when it is a bonus on top of the base rule.
- **`caps`** take an `amount`, a `unit` (`inr` of cashback, `reward_units` of points, or `spend_inr` of eligible spend) and a `period`. Use `shared_with` when several rules draw on one cap, and `beyond_cap` to say what happens past it.

Patterns that come up often:

- **Online vs in-store rates**: keep the mode-less base rule and add an `all_spend` rule with `modes`; it overrides the base for those modes.
- **Portal multipliers quoted as "10X"**: when the issuer caps only the bonus points, record the bonus as its own rate with `"includes_base": false`. Caps on such a rule limit the bonus only.
- **Caps pooled across rules**: repeat the cap on each rule and list the others in `shared_with`.
- **A category that earns the base rate but has its own cap** (for example insurance or utilities): add a category rule at the base rate carrying that cap.
- **Card-wide earning ceilings** go on the base rule.
- **Rolling limited-period offers** the issuer keeps renewing: set `effective_to` to the current window's end and `"renewed_periodically": true`.
- **Merchant-specific rules must use merchant ids.** Do not stand in a whole category for two or three named stores; add the merchants to the vocabulary instead.

- **A bonus that sits on an accelerated rate rather than the base** (an app bonus on top of a 10X travel rate): add `"stacks_on": "direct"`.
- **Limits that are not a fixed amount** (a multiple of other rewards, a yearly spend slab, the credit limit): describe them in `conditions` and set `"cap_unmodelled": true` so the site flags the figure.
- **Fees that apply at "X or more"**: set `"threshold_inclusive": true`.
- **A merchant whose vocabulary entry is itself an app** (for example Airtel Thanks): use a plain merchant rule, not `via`.

`via` also works on exclusions and spend charges, for terms that only apply when paying through a particular app or portal (for example a fee on education payments made through third-party apps). The calculator shows those as conditions on the result rather than applying them to every purchase.

### Reward currency

For points and miles, `default_value_inr` is the rupee value of one unit that the calculator uses. Pick a redemption route most cardholders can use, name it in `default_value_basis`, and list the alternatives under `redemption_options`.

### Exclusions and spend charges

- `exclusions` are spends that earn nothing. Record whether they still count towards the annual fee waiver and milestones when the issuer says so.
- `spend_charges` are fees the issuer adds to particular spends, such as a percentage on rent or on utility bills above a monthly threshold.

### Community notes

`community_notes` hold what cardholders report on Reddit and other forums: fine print that catches people out, lesser-known benefits, tips and devaluations. Paraphrase, do not quote posts or name users, link the thread as a source with `"kind": "community"`, and set `issuer_confirmed` after comparing with the issuer's documents. These notes are shown on the card page but never feed the calculator; the structured fields stay issuer-sourced.

## Code

The site in [`site/`](site/) is plain HTML, CSS and JavaScript with no build framework. The reward calculation lives in [`site/engine.js`](site/engine.js) and is covered by tests in [`test/`](test/). Run `npm run dev` to preview locally.

## Licence

By contributing you agree that code is released under the MIT licence and data under CC BY 4.0. See [LICENSE](LICENSE) and [LICENSE-DATA](LICENSE-DATA).
